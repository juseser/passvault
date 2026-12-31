import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const COST = { N: 32768, r: 8, p: 3 };
const MAX_MEMORY = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 64;

type Cost = typeof COST;

const deriveKey = (password: string, salt: Buffer, length: number, cost: Cost): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, length, { ...cost, maxmem: MAX_MEMORY }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });

const encodeHash = (salt: Buffer, key: Buffer): string =>
  ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64url"), key.toString("base64url")].join("$");

// Hash sin contraseña conocida: verificar contra él cuesta lo mismo que contra una cuenta real.
const DECOY_HASH = encodeHash(randomBytes(SALT_BYTES), randomBytes(KEY_BYTES));

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SALT_BYTES);
  return encodeHash(salt, await deriveKey(password, salt, KEY_BYTES, COST));
};

/** Sin `stored` (cuenta inexistente) hace el mismo trabajo y devuelve `false`. */
export const verifyPassword = async (password: string, stored?: string): Promise<boolean> => {
  const [, N, r, p, salt, hash] = (stored ?? DECOY_HASH).split("$");
  const expected = Buffer.from(hash, "base64url");
  const actual = await deriveKey(password, Buffer.from(salt, "base64url"), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected) && stored !== undefined;
};
