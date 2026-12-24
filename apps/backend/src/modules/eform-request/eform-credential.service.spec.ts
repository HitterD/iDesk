import { EFormCredentialService } from './eform-credential.service';

describe('EFormCredentialService file encryption', () => {
    const service = new EFormCredentialService({ get: () => 'ab'.repeat(32) } as never);
    const plain = Buffer.from('%PDF-1.7 Password: Fiktif#1');

    it('opens what it sealed, and the sealed file shows nothing', () => {
        const sealed = service.encryptBytes(plain);
        expect(sealed.toString('latin1')).not.toMatch(/PDF|Fiktif/);
        expect(service.encryptBytes(plain).equals(sealed)).toBe(false);
        expect(service.decryptBytes(sealed).equals(plain)).toBe(true);
    });

    it('refuses a changed file, a plain file and another key', () => {
        const sealed = service.encryptBytes(plain);
        sealed[sealed.length - 1] ^= 1;
        expect(() => service.decryptBytes(sealed)).toThrow();
        expect(() => service.decryptBytes(plain)).toThrow('Not an encrypted');
        const other = new EFormCredentialService({ get: () => 'cd'.repeat(32) } as never);
        expect(() => other.decryptBytes(service.encryptBytes(plain))).toThrow();
    });
});

describe('EFormCredentialService.decryptPassword', () => {
    const service = new EFormCredentialService({ get: () => 'ab'.repeat(32) } as never);

    it('gives back the stored password', () => {
        const { ciphertext, iv, authTag } = service.encrypt('S3cret!x');
        expect(ciphertext).not.toContain('S3cret');
        expect(service.decryptPassword({ encryptedPassword: ciphertext, passwordIv: iv, passwordAuthTag: authTag })).toBe('S3cret!x');
    });

    it('is empty when no password was ever stored', () => {
        expect(service.decryptPassword({ encryptedPassword: null, passwordIv: null, passwordAuthTag: null })).toBe('');
    });
});
