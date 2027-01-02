import { describe, expect, it } from 'vitest';
import {
  createVault,
  decryptCatalog,
  decryptObject,
  encryptCatalog,
  encryptObject,
  fromBase64,
  recoverVault,
  toBase64,
  unlockVault,
} from '../../src/crypto/vault';
import { deriveArgon } from '../../src/crypto/argon';
import { packetSchema } from '../../shared/protocol';
import { randomUUID } from 'node:crypto';

const passphrase = 'copper orchard sailboat winter river';
describe('encrypted vault format', () => {
  it('round-trips every byte value through base64 and rejects malformed text', () => {
    const every = Uint8Array.from({ length: 20_000 }, (_, i) => i % 256);
    for (const length of [0, 1, 2, 3, 256, 20_000]) {
      const bytes = every.slice(0, length);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
      expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    }
    expect(() => fromBase64('not base64!')).toThrow();
  });
  it('unlocks on a second client and rejects incorrect passwords', async () => {
    const { vault, envelope } = await createVault(passphrase, deriveArgon);
    const input = new TextEncoder().encode('private photograph bytes');
    const encrypted = await encryptObject(vault, 'original', input);
    const second = await unlockVault(JSON.parse(JSON.stringify(envelope)), passphrase, deriveArgon);
    expect(await decryptObject(second, encrypted.ref, encrypted.data)).toEqual(input);
    expect(JSON.stringify(envelope)).not.toContain(passphrase);
    expect(Buffer.from(encrypted.data).includes(Buffer.from(input))).toBe(false);
    await expect(unlockVault(envelope, 'incorrect passphrase', deriveArgon)).rejects.toThrow(
      'incorrect',
    );
  });
  it('authenticates ciphertext, object identity, purpose, and wrapped keys', async () => {
    const { vault } = await createVault(passphrase, deriveArgon);
    const object = await encryptObject(vault, 'thumbnail', new Uint8Array([1, 2, 3]));
    const changed = new Uint8Array(object.data);
    changed[0] ^= 1;
    await expect(decryptObject(vault, object.ref, changed)).rejects.toThrow();
    await expect(
      decryptObject(vault, { ...object.ref, id: crypto.randomUUID() }, object.data),
    ).rejects.toThrow();
    await expect(
      decryptObject(vault, { ...object.ref, purpose: 'original' }, object.data),
    ).rejects.toThrow();
    await expect(
      decryptObject(vault, { ...object.ref, vaultId: crypto.randomUUID() }, object.data),
    ).rejects.toThrow();
    await expect(
      decryptObject(
        vault,
        { ...object.ref, key: { ...object.ref.key, iv: 'A'.repeat(16) } },
        object.data,
      ),
    ).rejects.toThrow();
    expect(object.data.length).toBe(19);
    expect(fromBase64(object.ref.key.data)).toHaveLength(48);
  });
  it('recovers the same vault with a new passphrase', async () => {
    const original = await createVault(passphrase, deriveArgon);
    const object = await encryptObject(original.vault, 'original', new Uint8Array([4, 5]));
    const recovered = await recoverVault(
      original.envelope,
      original.recovery,
      'another random phrase with enough words',
      deriveArgon,
    );
    expect(await decryptObject(recovered.vault, object.ref, object.data)).toEqual(
      new Uint8Array([4, 5]),
    );
    const unlocked = await unlockVault(
      recovered.envelope,
      'another random phrase with enough words',
      deriveArgon,
    );
    expect(unlocked.vaultId).toBe(original.vault.vaultId);
    await expect(unlockVault(recovered.envelope, passphrase, deriveArgon)).rejects.toThrow();
    await expect(
      recoverVault(original.envelope, '00'.repeat(32), passphrase, deriveArgon),
    ).rejects.toThrow('Check the recovery secret');
  });
  it('does not blame the recovery secret when the device is too slow', async () => {
    const { envelope, recovery } = await createVault(passphrase, deriveArgon);
    await expect(
      recoverVault(envelope, recovery, passphrase, async () => {
        throw new Error('Unlock timed out.');
      }),
    ).rejects.toThrow('Unlock timed out.');
  });
  it('encrypts category names and rejects forged catalog types', async () => {
    const { vault } = await createVault(passphrase, deriveArgon);
    const catalog = { v: 1 as const, categories: ['secret category'], images: [] };
    const packet = await encryptCatalog(vault, catalog);
    expect(JSON.stringify(packet)).not.toContain('secret category');
    expect(await decryptCatalog(vault, packet)).toEqual(catalog);
    await expect(
      decryptCatalog(vault, { ...packet, ref: { ...packet.ref, purpose: 'preview' } }),
    ).rejects.toThrow();
  });
  it('carries a large collection and stops at the catalog size limit', async () => {
    const { vault } = await createVault(passphrase, deriveArgon);
    const one = new Uint8Array([1]);
    const refs = {
      original: (await encryptObject(vault, 'original', one)).ref,
      thumbnail: (await encryptObject(vault, 'thumbnail', one)).ref,
      preview: (await encryptObject(vault, 'preview', one)).ref,
    };
    const entry = (index: number) => ({
      id: randomUUID(),
      name: `photograph-${index}.jpeg`,
      category: 'Walks',
      added: new Date().toISOString(),
      mime: 'image/jpeg' as const,
      width: 4000,
      height: 3000,
      bytes: 900_000,
      ...refs,
      thumbEdge: 640,
    });
    const images = Array.from({ length: 3000 }, (_, index) => entry(index));
    const catalog = { v: 1 as const, categories: ['Walks'], images };
    const packet = await encryptCatalog(vault, catalog);
    // the packet schema has to hold what encryptCatalog is willing to produce
    expect(packetSchema.parse(packet).data.length).toBe(packet.data.length);
    expect((await decryptCatalog(vault, packet)).images).toHaveLength(3000);
    const tooMany = {
      ...catalog,
      images: [...images, ...Array.from({ length: 3000 }, (_, i) => entry(i + 3000))],
    };
    await expect(encryptCatalog(vault, tooMany)).rejects.toThrow('size limit');
  });
  it('rejects unbounded KDF parameters before deriving a key', async () => {
    const { envelope } = await createVault(passphrase, deriveArgon);
    let called = false;
    await expect(
      unlockVault(
        { ...envelope, kdf: { ...envelope.kdf, memory: 2 ** 40 } },
        passphrase,
        async () => {
          called = true;
          return new Uint8Array(32);
        },
      ),
    ).rejects.toThrow();
    expect(called).toBe(false);
  });
});
