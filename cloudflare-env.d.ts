declare namespace Cloudflare {
  interface Env {
    VITRINE_ADMIN_EMAIL?: string;
    VITRINE_ADMIN_SETUP_HASH?: string;
    VITRINE_ADMIN_SETUP_EXPIRES?: string;
    CUSTOMER_HTTP_MAPS_IMPORT?: Fetcher;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
