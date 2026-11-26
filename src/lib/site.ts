/**
 * Where the site lives. Render sets RENDER_EXTERNAL_URL (build and runtime); SITE_URL overrides it
 * once a custom domain is attached. Link previews need absolute URLs, so this feeds metadataBase.
 */
export const SITE_URL = (process.env.SITE_URL ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:3000").replace(/\/$/, "");

/**
 * MusicBrainz and Last.fm ask every client to identify itself with a way to reach its operator.
 * MUSICBRAINZ_CONTACT takes an email or URL; otherwise the public site URL is the contact.
 */
const contact = process.env.MUSICBRAINZ_CONTACT ?? (SITE_URL.startsWith("http://localhost") ? "local prototype" : SITE_URL);
export const USER_AGENT = `Liner/0.1 ( ${contact} )`;
