import sanitizeHtml from "sanitize-html";

/**
 * Robust HTML sanitization for article content, descriptions, and user-generated text.
 * Strips malicious scripts, event handlers (onload, onerror, onclick), dangerous protocols
 * (javascript:, vbscript:, data:text/html), and unauthorized iframes.
 * Preserves safe rich-text formatting, images, typography, and approved embeds (YouTube, Vimeo, Twitter).
 */
export const ARTICLE_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "h1", "h2", "h3", "h4", "h5", "h6",
    "blockquote", "p", "a", "ul", "ol", "li",
    "b", "i", "strong", "em", "strike", "code", "hr", "br", "div",
    "table", "thead", "caption", "tbody", "tr", "th", "td", "pre",
    "iframe", "img", "figure", "figcaption", "span", "sub", "sup", "u"
  ],
  allowedAttributes: {
    a: ["href", "name", "target", "rel", "title", "class"],
    img: ["src", "srcset", "alt", "title", "width", "height", "loading", "class", "style"],
    iframe: ["src", "width", "height", "frameborder", "allow", "allowfullscreen", "title", "class", "style"],
    figure: ["class", "style", "contenteditable"],
    figcaption: ["class", "style"],
    p: ["class", "style", "dir"],
    div: ["class", "style"],
    span: ["class", "style"],
    table: ["class", "style", "border", "cellpadding", "cellspacing"],
    td: ["class", "style", "colspan", "rowspan"],
    th: ["class", "style", "colspan", "rowspan"],
    "*": ["id", "data-*"]
  },
  allowedIframeHostnames: [
    "www.youtube.com",
    "youtube.com",
    "www.youtube-nocookie.com",
    "player.vimeo.com",
    "platform.twitter.com",
    "twitter.com",
    "x.com"
  ],
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: {
    img: ["http", "https", "data"]
  },
  transformTags: {
    a: (tagName, attribs) => {
      // Ensure all links have safe rel attributes to prevent reverse tabnabbing
      const href = attribs.href || "";
      const isExternal = href.startsWith("http://") || href.startsWith("https://");
      return {
        tagName: "a",
        attribs: {
          ...attribs,
          ...(isExternal ? { rel: "noopener noreferrer" } : {})
        }
      };
    }
  }
};

/**
 * Sanitizes rich-text HTML string.
 */
export function sanitizeArticleHtml(dirtyHtml: string | null | undefined): string {
  if (!dirtyHtml || typeof dirtyHtml !== "string") return "";
  return sanitizeHtml(dirtyHtml, ARTICLE_SANITIZE_OPTIONS);
}

/**
 * Strips all HTML tags and returns clean plain text (for titles, slugs, summaries).
 */
export function sanitizePlainText(dirtyText: string | null | undefined): string {
  if (!dirtyText || typeof dirtyText !== "string") return "";
  return sanitizeHtml(dirtyText, {
    allowedTags: [],
    allowedAttributes: {}
  }).trim();
}
