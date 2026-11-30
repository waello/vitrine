declare namespace Cloudflare {
  interface Env {
    VITRINE_ADMIN_EMAIL?: string;
    VITRINE_ADMIN_SETUP_HASH?: string;
    VITRINE_ADMIN_SETUP_EXPIRES?: string;
    CUSTOMER_HTTP_MAPS_IMPORT?: Fetcher;
    DB?: D1Database;
    BUCKET?: R2Bucket;
    OPENAI_API_KEY?: string;
    OPENAI_BASE_URL?: string;
    OPENAI_VISION_MODEL?: string;
    VITRINE_VISION_API_KEY?: string;
    VITRINE_VISION_PROVIDER?: string;
    VITRINE_VISION_MODEL?: string;
    VITRINE_VISION_BASE_URL?: string;
    GEMINI_API_KEY?: string;
    ANTHROPIC_API_KEY?: string;
    GOOGLE_PLACES_API_KEY?: string;
    VITRINE_SIDECAR_URL?: string;
    VITRINE_SIDECAR_URLS?: string;
    VITRINE_SIDECAR_TOKEN?: string;
    VITRINE_IG_SESSIONID?: string;
    VITRINE_SOCIAL_PROXY_URL?: string;
  }
}
