/**
 * Lets webpack 4 run on Node 17 and later.
 *
 * webpack 4 (and loaders it uses) hash with md4. Node 17+ ships OpenSSL 3, which no longer
 * offers md4, so the build stops with ERR_OSSL_EVP_UNSUPPORTED. The usual workaround,
 * NODE_OPTIONS=--openssl-legacy-provider, is refused by Node 16, so instead md4 is mapped to
 * sha256 here. The hashes only name build files and caches, so the algorithm doesn't matter.
 *
 * Require this file at the top of a webpack config. It changes crypto.createHash for the
 * whole build process, and only once.
 */
const crypto = require('crypto');

if (!crypto.createHash.md4Fix) {
  const originalCreateHash = crypto.createHash;

  const createHash = (algorithm, ...args) =>
    originalCreateHash(algorithm === 'md4' ? 'sha256' : algorithm, ...args);

  createHash.md4Fix = true;
  crypto.createHash = createHash;
}
