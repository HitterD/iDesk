import { EFormCredentialService } from './eform-credential.service';

describe('EFormCredentialService.decryptPassword', () => {
    const service = new EFormCredentialService({ get: () => 'ab'.repeat(32) } as never);

    it('gives back the stored password', () => {
        const { ciphertext, iv, authTag } = service.encrypt('S3cret!x');
        expect(ciphertext).not.toContain('S3cret');
        expect(service.decryptPassword({ encryptedPassword: ciphertext, passwordIv: iv, passwordAuthTag: authTag, passwordKept: false })).toBe('S3cret!x');
    });

    it('is empty when the old password stays valid', () => {
        expect(service.decryptPassword({ encryptedPassword: null, passwordIv: null, passwordAuthTag: null, passwordKept: true })).toBe('');
    });
});
