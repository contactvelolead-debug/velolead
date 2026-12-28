/**
 * The one Meta Graph API version every call uses. Change it here and nowhere else.
 *
 * Meta retires versions on a schedule, and a call to a retired one is silently
 * answered by a newer version instead of failing, so a stale value here gives no
 * error to notice. It sat at v19.0 for five months after v19.0 expired.
 *
 * v26.0 was released 29 Jul 2026 and is the version Meta's WhatsApp docs use.
 * Schedule: https://developers.facebook.com/docs/graph-api/changelog/versions/
 */
export const GRAPH_VERSION = "v26.0";
