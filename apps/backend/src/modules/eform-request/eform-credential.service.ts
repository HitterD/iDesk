import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import type { EFormCredential } from './entities/eform-credential.entity';

const FILE_MARKER = Buffer.from('EFC1');
const IV_BYTES = 12;
const TAG_BYTES = 16;

@Injectable()
export class EFormCredentialService {
  private readonly algorithm = 'aes-256-gcm';

  constructor(private readonly config: ConfigService) {}

  private getKey(): Buffer {
    const secret = this.config.get<string>('EFORM_ENCRYPTION_KEY');
    if (!secret || !/^[0-9a-fA-F]{64}$/.test(secret)) {
      throw new Error('EFormCredentialService requires a 32-byte EFORM_ENCRYPTION_KEY');
    }
    return Buffer.from(secret, 'hex');
  }

  encrypt(text: string): { ciphertext: string; iv: string; authTag: string } {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(this.algorithm, this.getKey(), iv);
    let ciphertext = cipher.update(text, 'utf8', 'hex');
    ciphertext += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return { ciphertext, iv: iv.toString('hex'), authTag };
  }

  decrypt(ciphertext: string, iv: string, authTag: string): string {
    const decipher = crypto.createDecipheriv(
      this.algorithm,
      this.getKey(),
      Buffer.from(iv, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));
    let plaintext = decipher.update(ciphertext, 'hex', 'utf8');
    plaintext += decipher.final('utf8');
    return plaintext;
  }

  /** A whole file (the document copy that carries a password): marker, iv, tag, then the encrypted bytes. */
  encryptBytes(plain: Buffer): Buffer {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(this.algorithm, this.getKey(), iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([FILE_MARKER, iv, cipher.getAuthTag(), body]);
  }

  decryptBytes(sealed: Buffer): Buffer {
    const ivAt = FILE_MARKER.length;
    const tagAt = ivAt + IV_BYTES;
    const bodyAt = tagAt + TAG_BYTES;
    if (sealed.length < bodyAt || !sealed.subarray(0, ivAt).equals(FILE_MARKER)) throw new Error('Not an encrypted e-form file');
    const decipher = crypto.createDecipheriv(this.algorithm, this.getKey(), sealed.subarray(ivAt, tagAt), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(sealed.subarray(tagAt, bodyAt));
    return Buffer.concat([decipher.update(sealed.subarray(bodyAt)), decipher.final()]);
  }

  /** The stored password, or '' when none was ever stored (`passwordKept` on a first grant). */
  decryptPassword(row: Pick<EFormCredential, 'encryptedPassword' | 'passwordIv' | 'passwordAuthTag'>): string {
    if (!row.encryptedPassword) return '';
    return this.decrypt(row.encryptedPassword, row.passwordIv!, row.passwordAuthTag!);
  }
}
