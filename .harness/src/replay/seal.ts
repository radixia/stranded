import {
  createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync,
  randomBytes, type KeyObject,
} from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

// X25519, HKDF-SHA256 and AES-256-GCM. Whoever holds only the public key can seal but never open.
const magic = Buffer.from('STRANDED-SEAL-1\n')
const point = 44
const spki = (key: KeyObject) => key.export({ type: 'spki', format: 'der' })
const derive = (secret: Buffer, sender: Buffer, recipient: Buffer) =>
  Buffer.from(hkdfSync('sha256', secret, Buffer.concat([sender, recipient]), magic, 32))

export function keygen(path: string) {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  writeFileSync(path + '.key', privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  writeFileSync(path + '.pub', publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' })
}

export function seal(content: Buffer, recipient: string) {
  const key = createPublicKey(readFileSync(recipient))
  if (key.asymmetricKeyType !== 'x25519') throw Error('Expected a public key made by replay keygen')
  const own = generateKeyPairSync('x25519')
  const sender = spki(own.publicKey)
  const iv = randomBytes(12)
  const cipher = createCipheriv(
    'aes-256-gcm', derive(diffieHellman({ privateKey: own.privateKey, publicKey: key }), sender, spki(key)), iv,
  )
  const header = Buffer.concat([magic, sender, iv])
  cipher.setAAD(header)
  const body = Buffer.concat([cipher.update(content), cipher.final()])
  return Buffer.concat([header, cipher.getAuthTag(), body])
}

export function open(sealed: Buffer, keyFile: string) {
  if (!sealed.subarray(0, magic.length).equals(magic)) throw Error('Not a sealed replay')
  const privateKey = createPrivateKey(readFileSync(keyFile))
  const ivAt = magic.length + point
  const tagAt = ivAt + 12
  const sender = sealed.subarray(magic.length, ivAt)
  const secret = diffieHellman({ privateKey, publicKey: createPublicKey({ key: sender, type: 'spki', format: 'der' }) })
  const decipher = createDecipheriv(
    'aes-256-gcm', derive(secret, sender, spki(createPublicKey(privateKey))), sealed.subarray(ivAt, tagAt),
  )
  decipher.setAAD(sealed.subarray(0, tagAt))
  decipher.setAuthTag(sealed.subarray(tagAt, tagAt + 16))
  return Buffer.concat([decipher.update(sealed.subarray(tagAt + 16)), decipher.final()])
}
