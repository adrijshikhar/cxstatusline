/**
 * Redaction for anything that reaches a public-ish surface, such as an issue body or a thrown error
 * message. A subprocess can echo a credential that GitHub itself would not mask.
 */

/** `ghp_`/`ghs_`/`gho_`/`ghu_`/`ghr_` tokens. */
const CLASSIC_TOKEN = /\bgh[porsu]_[A-Za-z0-9]{16,}/g;
/** Fine-grained personal access tokens. */
const FINE_GRAINED_TOKEN = /\bgithub_pat_[A-Za-z0-9_]{20,}/g;
/** Any line carrying an Authorization header, header value included. */
const AUTH_HEADER = /^.*\bauthorization\s*:.*$/gim;
/** A URL with a query string - presigned asset URLs put their signature there. */
const QUERY_URL = /\bhttps?:\/\/[^\s"'<>]+\?[^\s"'<>]*/g;

const TOKEN_PLACEHOLDER = "[redacted-token]";

/** Strip credentials from `text`. Never throws; a redacted string is always safe to publish. */
export function redact(text: string): string {
  return text
    .replace(FINE_GRAINED_TOKEN, TOKEN_PLACEHOLDER)
    .replace(CLASSIC_TOKEN, TOKEN_PLACEHOLDER)
    .replace(QUERY_URL, (url) => `${url.slice(0, url.indexOf("?"))}?[redacted-query]`)
    .replace(AUTH_HEADER, "[redacted-authorization-header]");
}
