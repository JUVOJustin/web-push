declare module "http_ece" {
  import type { ECDH } from "node:crypto";

  export const decrypt: (
    data: Buffer,
    options: { version: "aes128gcm"; privateKey: ECDH; authSecret: Buffer }
  ) => Buffer;
}
