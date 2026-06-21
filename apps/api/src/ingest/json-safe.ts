/**
 * Convert an mtcute TL object (which may contain BigInt and Uint8Array values)
 * into a JSON-serializable structure for storage in a Prisma Json column.
 */
export function toJsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, val) => {
      if (typeof val === 'bigint') return val.toString();
      if (val instanceof Uint8Array) return Buffer.from(val).toString('base64');
      return val;
    }),
  );
}
