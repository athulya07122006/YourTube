/**
 * Language script ranges for reliable, deterministic detection
 */
const SCRIPT_RANGES = [
  { code: "ml", name: "Malayalam", regex: /[\u0D00-\u0D7F]/g },
  { code: "hi", name: "Hindi", regex: /[\u0900-\u097F]/g },
  { code: "ta", name: "Tamil", regex: /[\u0B80-\u0BFF]/g },
  { code: "te", name: "Telugu", regex: /[\u0C00-\u0C7F]/g },
  { code: "kn", name: "Kannada", regex: /[\u0C80-\u0CFF]/g },
  { code: "bn", name: "Bengali", regex: /[\u0980-\u09FF]/g },
  { code: "gu", name: "Gujarati", regex: /[\u0A80-\u0AFF]/g },
  { code: "pa", name: "Punjabi", regex: /[\u0A00-\u0A7F]/g },
  { code: "ar", name: "Arabic", regex: /[\u0600-\u06FF]/g },
  { code: "ru", name: "Russian", regex: /[\u0400-\u04FF]/g },
  { code: "ja", name: "Japanese", regex: /[\u3040-\u30FF]/g },
  { code: "ko", name: "Korean", regex: /[\uAC00-\uD7AF]/g },
  { code: "zh", name: "Chinese", regex: /[\u4E00-\u9FFF]/g },
];

/**
 * Detect language of text using deterministic script analysis and heuristics
 * returning both the code and whether detection confidence is high.
 * @param {string} text
 * @returns {{ code: string, confident: boolean }}
 */
export const detectLanguageInfo = (text) => {
  if (!text || typeof text !== "string") return { code: "en", confident: false };

  const cleanText = text.trim();
  if (!cleanText) return { code: "en", confident: false };

  // Check Non-Latin Scripts first by character frequency
  let maxCount = 0;
  let detectedCode = null;

  for (const script of SCRIPT_RANGES) {
    const matches = cleanText.match(script.regex);
    if (matches && matches.length > maxCount) {
      maxCount = matches.length;
      detectedCode = script.code;
    }
  }

  // If at least 2 characters matched a specific script, return it with high confidence
  if (detectedCode && maxCount >= 2) {
    return { code: detectedCode, confident: true };
  }

  // Latin script language heuristics
  const lower = cleanText.toLowerCase();

  // Spanish indicators
  if (/[áéíóúñ¿¡]/.test(cleanText) || /\b(el|la|los|las|de|que|es|en|por|con|para|bueno|gracias|hola)\b/.test(lower)) {
    return { code: "es", confident: true };
  }

  // French indicators
  if (/[àâçéèêëîïôûù]/.test(cleanText) || /\b(le|la|les|des|un|une|est|et|que|dans|merci|tres|bonjour)\b/.test(lower)) {
    return { code: "fr", confident: true };
  }

  // German indicators
  if (/[äöüß]/.test(cleanText) || /\b(der|die|das|und|ist|nicht|mit|sehr|danke|hallo)\b/.test(lower)) {
    return { code: "de", confident: true };
  }

  // Fallback for unrecognized / ambiguous Latin-script comments (low confidence)
  return { code: "en", confident: false };
};

/**
 * Detect language of text using deterministic script analysis and heuristics
 * @param {string} text
 * @returns {string} Language code (e.g. "en", "ml", "hi", "ta", "es", "fr")
 */
export const detectLanguage = (text) => detectLanguageInfo(text).code;

/**
 * Helper to decode HTML entities returned by translation engines
 */
const decodeHtmlEntities = (str) => {
  if (!str || typeof str !== "string") return str;
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
};

/**
 * Base Abstract Translation Provider
 */
export class TranslationProvider {
  async translate(text, targetLang, sourceLang = "auto") {
    throw new Error("translate() must be implemented by subclass.");
  }
}

/**
 * Mock Translation Provider for offline unit testing
 */
export class MockTranslationProvider extends TranslationProvider {
  async translate(text, targetLang, sourceLang = "auto") {
    const languageNames = {
      en: "English",
      hi: "Hindi",
      ml: "Malayalam",
      ta: "Tamil",
      te: "Telugu",
      es: "Spanish",
      fr: "French",
      de: "German",
      ar: "Arabic",
      zh: "Chinese",
      ja: "Japanese",
    };

    const targetName = languageNames[targetLang] || targetLang;

    // Dictionary mappings for common video comment phrases
    const sampleTranslations = {
      en: {
        namaste: "Hello",
        shukriya: "Thank you",
        adipoli: "Awesome",
        super: "Super",
      },
      es: {
        hello: "Hola",
        "great video": "Excelente video",
        "thank you": "Gracias",
      },
      hi: {
        hello: "नमस्ते",
        "great video": "बहुत बढ़िया वीडियो",
        "thank you": "धन्यवाद",
      },
      ml: {
        hello: "നമസ്കാരം",
        "great video": "വളരെ മികച്ച വീഡിയോ",
        "thank you": "നന്ദി",
      },
    };

    const lowerText = text.toLowerCase().trim();
    if (sampleTranslations[targetLang] && sampleTranslations[targetLang][lowerText]) {
      return {
        translatedText: sampleTranslations[targetLang][lowerText],
        detectedSourceLang: sourceLang === "auto" ? detectLanguage(text) : sourceLang,
        provider: "mock",
      };
    }

    return {
      translatedText: `[${targetName}] ${text}`,
      detectedSourceLang: sourceLang === "auto" ? detectLanguage(text) : sourceLang,
      provider: "mock",
    };
  }
}

const DEFAULT_TRANSLATION_TIMEOUT_MS = 8000;

export const getTranslationTimeoutMs = () => {
  const parsed = Number.parseInt(process.env.TRANSLATION_TIMEOUT_MS || "", 10);
  if (Number.isFinite(parsed) && parsed >= 500 && parsed <= 30000) {
    return parsed;
  }
  return DEFAULT_TRANSLATION_TIMEOUT_MS;
};

export class TranslationServiceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "TranslationServiceError";
    this.statusCode = options.statusCode || 502;
    this.code = options.code || "TRANSLATION_FAILED";
    this.isConfigError = Boolean(options.isConfigError);
    this.isRateLimit = Boolean(options.isRateLimit || options.statusCode === 429);
    this.isTimeout = Boolean(options.isTimeout || options.statusCode === 504);
    this.internalMessage = options.internalMessage || message;
  }
}

const sanitizeLogDetail = (value) => {
  if (!value) return "";
  return String(value)
    .replace(/([?&](?:key|api_key|de|q|text)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s]*/gi, "$1?[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
};

// 15-minute cooldown circuit breaker for Google's unofficial translate_a/single endpoint
export const UNOFFICIAL_GOOGLE_COOLDOWN_MS = 15 * 60 * 1000;
let unofficialGoogleBlockedUntil = 0;

export const isUnofficialGoogleCircuitOpen = (now = Date.now()) =>
  now < unofficialGoogleBlockedUntil;

export const tripUnofficialGoogleCircuit = (now = Date.now()) => {
  unofficialGoogleBlockedUntil = now + UNOFFICIAL_GOOGLE_COOLDOWN_MS;
};

export const resetUnofficialGoogleCircuit = () => {
  unofficialGoogleBlockedUntil = 0;
};

export const setUnofficialGoogleCircuitBlockedUntilForTesting = (timestampMs = 0) => {
  unofficialGoogleBlockedUntil = Number(timestampMs) || 0;
};

const isHtmlPayload = (rawText = "", contentType = "") => {
  const ct = String(contentType || "").toLowerCase();
  const trimmed = String(rawText || "").trim().toLowerCase();
  return (
    ct.includes("text/html") ||
    trimmed.startsWith("<!doctype") ||
    trimmed.startsWith("<html") ||
    trimmed.includes("<title>")
  );
};

const fetchWithTimeout = async (url, options = {}, timeoutMs = getTranslationTimeoutMs()) => {
  const controller = new AbortController();
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(
        new TranslationServiceError("Translation request timed out.", {
          statusCode: 504,
          code: "TRANSLATION_TIMEOUT",
          isTimeout: true,
          internalMessage: `Upstream request timed out after ${timeoutMs}ms`,
        })
      );
    }, timeoutMs);
  });

  try {
    const fetchPromise = fetch(url, {
      ...options,
      signal: controller.signal,
    }).catch((err) => {
      if (err?.name === "AbortError" || err instanceof TranslationServiceError) {
        throw new TranslationServiceError("Translation request timed out.", {
          statusCode: 504,
          code: "TRANSLATION_TIMEOUT",
          isTimeout: true,
          internalMessage: sanitizeLogDetail(err.message),
        });
      }
      throw new TranslationServiceError("Translation service is temporarily unreachable.", {
        statusCode: 502,
        code: "TRANSLATION_NETWORK_ERROR",
        internalMessage: sanitizeLogDetail(err.message),
      });
    });

    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
  }
};

const parseProviderJson = async (response, providerName) => {
  const contentType = response.headers?.get?.("content-type") || "";
  const rawText = await response.text();
  const htmlDetected = isHtmlPayload(rawText, contentType);

  if (!response.ok) {
    const status = response.status;
    if (status === 429) {
      throw new TranslationServiceError("Translation rate limit exceeded.", {
        statusCode: 429,
        code: "TRANSLATION_RATE_LIMITED",
        isRateLimit: true,
        internalMessage: `${providerName} returned HTTP 429${htmlDetected ? " (HTML/CAPTCHA)" : ""}`,
      });
    }
    throw new TranslationServiceError("Translation upstream request failed.", {
      statusCode: 502,
      code: "TRANSLATION_UPSTREAM_ERROR",
      httpStatus: status,
      internalMessage: `${providerName} returned HTTP ${status}${htmlDetected ? " (HTML response)" : ""}`,
    });
  }

  if (htmlDetected) {
    throw new TranslationServiceError("Translation upstream returned an unexpected response.", {
      statusCode: 502,
      code: "TRANSLATION_INVALID_RESPONSE",
      internalMessage: `${providerName} returned HTML instead of JSON`,
    });
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw new TranslationServiceError("Translation upstream returned malformed data.", {
      statusCode: 502,
      code: "TRANSLATION_INVALID_JSON",
      internalMessage: `${providerName} returned invalid JSON payload`,
    });
  }
};

/**
 * Google Translation Provider
 * Prefers official Google Cloud Translation API v2 when GOOGLE_TRANSLATE_API_KEY is configured,
 * and falls back to the legacy Google Translate endpoint when needed.
 */
export class GoogleTranslateProvider extends TranslationProvider {
  constructor(apiKey, options = {}) {
    super();
    this.apiKey = apiKey || "";
    this.timeoutMs = options.timeoutMs;
  }

  async translate(text, targetLang, sourceLang = "auto") {
    if (!text || typeof text !== "string" || !text.trim()) {
      return {
        translatedText: "",
        detectedSourceLang: sourceLang,
        provider: "google",
      };
    }

    const cleanTargetLang = (targetLang || "en").toLowerCase().trim();
    const cleanSourceLang =
      !sourceLang || sourceLang === "auto" ? "auto" : sourceLang.toLowerCase().trim();
    const timeoutMs = this.timeoutMs || getTranslationTimeoutMs();

    // 1. Prefer official Google Cloud Translation API v2 when API key is configured
    if (this.apiKey) {
      try {
        const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(this.apiKey)}`;
        const payload = {
          q: text,
          target: cleanTargetLang,
          format: "text",
          ...(cleanSourceLang !== "auto" ? { source: cleanSourceLang } : {}),
        };

        const response = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          timeoutMs
        );

        const data = await parseProviderJson(response, "GoogleCloudTranslate");
        const translationResult = data.data?.translations?.[0];
        if (translationResult?.translatedText) {
          return {
            translatedText: decodeHtmlEntities(translationResult.translatedText),
            detectedSourceLang: translationResult.detectedSourceLanguage || cleanSourceLang,
            provider: "google-cloud",
          };
        }
      } catch (err) {
        console.warn(
          `[GoogleTranslateProvider] Official Cloud API failed (${err.internalMessage || sanitizeLogDetail(err.message)}). Trying legacy endpoint.`
        );
      }
    }

    // 2. Unofficial Google Translate fallback endpoint (protected by 15-minute circuit breaker)
    if (isUnofficialGoogleCircuitOpen()) {
      throw new TranslationServiceError("Primary translation endpoint is temporarily in cooldown.", {
        statusCode: 503,
        code: "TRANSLATION_COOLDOWN",
        internalMessage: "GoogleTranslateGTX skipped (15-minute circuit breaker active)",
      });
    }

    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(cleanSourceLang)}&tl=${encodeURIComponent(cleanTargetLang)}&dt=t&q=${encodeURIComponent(text)}`;

    let data;
    try {
      const response = await fetchWithTimeout(
        url,
        {
          method: "GET",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
        },
        timeoutMs
      );

      data = await parseProviderJson(response, "GoogleTranslateGTX");
    } catch (gtxErr) {
      if (
        gtxErr?.isRateLimit ||
        gtxErr?.isTimeout ||
        gtxErr?.code === "TRANSLATION_INVALID_RESPONSE" ||
        gtxErr?.code === "TRANSLATION_INVALID_JSON" ||
        gtxErr?.code === "TRANSLATION_UPSTREAM_ERROR" ||
        gtxErr?.code === "TRANSLATION_NETWORK_ERROR"
      ) {
        tripUnofficialGoogleCircuit();
      }
      throw gtxErr;
    }

    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      tripUnofficialGoogleCircuit();
      throw new TranslationServiceError("Invalid translation response structure.", {
        statusCode: 502,
        code: "TRANSLATION_INVALID_RESPONSE",
        internalMessage: "GoogleTranslateGTX returned unexpected JSON structure",
      });
    }

    const translatedText = data[0]
      .filter((segment) => Boolean(segment && segment[0]))
      .map((segment) => segment[0])
      .join("");

    if (!translatedText || !translatedText.trim()) {
      throw new TranslationServiceError("Empty translation returned by provider.", {
        statusCode: 502,
        code: "TRANSLATION_EMPTY",
        internalMessage: "GoogleTranslateGTX returned empty translation",
      });
    }

    const detectedSource =
      data[2] || (cleanSourceLang !== "auto" ? cleanSourceLang : detectLanguage(text));

    return {
      translatedText: decodeHtmlEntities(translatedText),
      detectedSourceLang: detectedSource,
      provider: "google",
    };
  }
}

/**
 * Splits text into chunks whose UTF-8 byte length never exceeds maxBytes (450 bytes default),
 * preserving punctuation/whitespace boundaries and never splitting Unicode code points (surrogate pairs).
 */
export const splitTextIntoUtf8Chunks = (text, maxBytes = 450) => {
  if (!text || Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text ? [text] : [];
  }

  const pushCodePointPieces = (token, out) => {
    let piece = "";
    for (const codePoint of token) {
      if (Buffer.byteLength(codePoint, "utf8") > maxBytes) {
        continue;
      }
      const next = piece + codePoint;
      if (Buffer.byteLength(next, "utf8") > maxBytes) {
        if (piece) out.push(piece);
        piece = codePoint;
      } else {
        piece = next;
      }
    }
    if (piece) out.push(piece);
  };

  const tokens = text.split(/(\s+)/);
  const chunks = [];
  let current = "";

  for (const token of tokens) {
    if (!token) continue;
    const candidate = current + token;
    if (Buffer.byteLength(candidate, "utf8") <= maxBytes) {
      current = candidate;
      continue;
    }

    if (current.trim()) {
      chunks.push(current.trim());
      current = "";
    }

    if (Buffer.byteLength(token, "utf8") <= maxBytes) {
      current = /^\s+$/.test(token) ? "" : token;
    } else {
      const pieces = [];
      pushCodePointPieces(token.trim(), pieces);
      for (let i = 0; i < pieces.length; i += 1) {
        if (i < pieces.length - 1) {
          chunks.push(pieces[i]);
        } else {
          current = pieces[i];
        }
      }
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
};

/**
 * MyMemory Free Translation Provider (no API key required; 5k chars/day anon, 50k/day with email)
 */
export class MyMemoryTranslationProvider extends TranslationProvider {
  constructor(options = {}) {
    super();
    this.email = (options.email || "").trim();
    this.timeoutMs = options.timeoutMs;
  }

  async translate(text, targetLang, sourceLang = "auto") {
    if (!text || typeof text !== "string" || !text.trim()) {
      return {
        translatedText: "",
        detectedSourceLang: sourceLang,
        provider: "mymemory",
      };
    }

    const cleanTargetLang = (targetLang || "en").toLowerCase().trim();
    const detected = detectLanguageInfo(text);
    const hasExplicitSource = Boolean(sourceLang && sourceLang !== "auto");
    const resolvedSource = hasExplicitSource
      ? sourceLang.toLowerCase().trim()
      : detected.code || "en";

    // Do not return/cache untranslated passthrough when language detection was uncertain
    if (!hasExplicitSource && !detected.confident && resolvedSource === cleanTargetLang) {
      throw new TranslationServiceError(
        "Unable to translate this comment right now. Please try again later.",
        {
          statusCode: 503,
          code: "TRANSLATION_RETRYABLE",
          internalMessage: "MyMemory skipped uncertain auto->target passthrough",
        }
      );
    }

    // MyMemory rejects identical source|target langpair ("PLEASE SELECT TWO DISTINCT LANGUAGES")
    if (resolvedSource === cleanTargetLang) {
      return {
        translatedText: text,
        detectedSourceLang: resolvedSource,
        provider: "mymemory",
      };
    }

    const timeoutMs = this.timeoutMs || getTranslationTimeoutMs();
    const chunks = splitTextIntoUtf8Chunks(text, 450);
    const translatedChunks = [];

    for (const chunk of chunks) {
      const params = new URLSearchParams({
        q: chunk,
        langpair: `${resolvedSource}|${cleanTargetLang}`,
      });
      if (this.email) {
        params.set("de", this.email);
      }

      const url = `https://api.mymemory.translated.net/get?${params.toString()}`;
      const response = await fetchWithTimeout(
        url,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
        timeoutMs
      );

      const data = await parseProviderJson(response, "MyMemory");
      const status = Number(data?.responseStatus || 200);
      if (status === 429 || data?.quotaFinished) {
        throw new TranslationServiceError("Translation quota temporarily exhausted.", {
          statusCode: 429,
          code: "TRANSLATION_RATE_LIMITED",
          isRateLimit: true,
          internalMessage: `MyMemory quota/rate limit (status ${status})`,
        });
      }
      if (status !== 200 || !data?.responseData?.translatedText) {
        throw new TranslationServiceError("Fallback translation provider failed.", {
          statusCode: 502,
          code: "TRANSLATION_UPSTREAM_ERROR",
          internalMessage: `MyMemory status ${status}`,
        });
      }

      const chunkText = decodeHtmlEntities(String(data.responseData.translatedText));
      if (chunkText.toUpperCase().startsWith("MYMEMORY WARNING:")) {
        throw new TranslationServiceError("Translation quota temporarily exhausted.", {
          statusCode: 429,
          code: "TRANSLATION_RATE_LIMITED",
          isRateLimit: true,
          internalMessage: "MyMemory returned MYMEMORY WARNING quota limit",
        });
      }

      translatedChunks.push(chunkText);
    }

    return {
      translatedText: translatedChunks.join(" "),
      detectedSourceLang: resolvedSource,
      provider: "mymemory",
    };
  }
}

/**
 * LibreTranslate Provider (Open Source self-hostable or cloud)
 */
export class LibreTranslateProvider extends TranslationProvider {
  constructor(baseUrl, apiKey, options = {}) {
    super();
    this.baseUrl = (baseUrl || "https://libretranslate.com").replace(/\/+$/, "");
    this.apiKey = apiKey || "";
    this.timeoutMs = options.timeoutMs;
  }

  async translate(text, targetLang, sourceLang = "auto") {
    const url = `${this.baseUrl}/translate`;
    const payload = {
      q: text,
      source: sourceLang || "auto",
      target: targetLang,
      format: "text",
      ...(this.apiKey ? { api_key: this.apiKey } : {}),
    };

    const response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      this.timeoutMs || getTranslationTimeoutMs()
    );

    const data = await parseProviderJson(response, "LibreTranslate");
    if (!data?.translatedText) {
      throw new TranslationServiceError("LibreTranslate returned empty translation.", {
        statusCode: 502,
        code: "TRANSLATION_EMPTY",
        internalMessage: "LibreTranslate response missing translatedText",
      });
    }

    return {
      translatedText: decodeHtmlEntities(data.translatedText),
      detectedSourceLang: data.detectedLanguage?.language || sourceLang,
      provider: "libretranslate",
    };
  }
}

/**
 * Composite Provider with Ordered Fallback Chain (never falls back to mock in production)
 */
export class FallbackTranslationProvider extends TranslationProvider {
  constructor(providers = []) {
    super();
    this.providers = providers.filter(Boolean);
  }

  async translate(text, targetLang, sourceLang = "auto") {
    let lastError = null;
    for (let i = 0; i < this.providers.length; i += 1) {
      const provider = this.providers[i];
      try {
        return await provider.translate(text, targetLang, sourceLang);
      } catch (err) {
        lastError = err;
        if (i < this.providers.length - 1) {
          console.warn(
            `[Translation] Primary provider failed (${err.internalMessage || sanitizeLogDetail(err.message)}). Falling back to secondary provider.`
          );
        }
      }
    }

    if (lastError instanceof TranslationServiceError) {
      throw lastError;
    }
    throw new TranslationServiceError("Translation failed. Please try again later.", {
      statusCode: 502,
      code: "TRANSLATION_FAILED",
      internalMessage: sanitizeLogDetail(lastError?.message || "All providers failed"),
    });
  }
}

const buildSingleProvider = (providerName) => {
  const normalized = (providerName || "").toLowerCase().trim();
  if (normalized === "google") {
    return new GoogleTranslateProvider(process.env.GOOGLE_TRANSLATE_API_KEY);
  }
  if (normalized === "mymemory") {
    return new MyMemoryTranslationProvider({ email: process.env.MYMEMORY_EMAIL });
  }
  if (normalized === "libre") {
    return new LibreTranslateProvider(
      process.env.LIBRETRANSLATE_URL,
      process.env.LIBRETRANSLATE_API_KEY
    );
  }
  return null;
};

/**
 * Provider Factory
 */
export const getTranslationProvider = () => {
  const providerType = (process.env.TRANSLATION_PROVIDER || "google").toLowerCase().trim();
  const isProd = process.env.NODE_ENV === "production";

  if (providerType === "mock") {
    if (isProd) {
      return {
        translate: async () => {
          throw new TranslationServiceError("Translation service is not configured for production.", {
            statusCode: 503,
            code: "TRANSLATION_UNCONFIGURED",
            isConfigError: true,
            internalMessage: "MockTranslationProvider is disabled in production",
          });
        },
      };
    }
    return new MockTranslationProvider();
  }

  const primary = buildSingleProvider(providerType);
  if (!primary) {
    return {
      translate: async () => {
        throw new TranslationServiceError(
          "Translation service is not properly configured.",
          {
            statusCode: 503,
            code: "TRANSLATION_UNCONFIGURED",
            isConfigError: true,
            internalMessage: `Unsupported TRANSLATION_PROVIDER '${providerType}'`,
          }
        );
      },
    };
  }

  // Configurable fallback provider (defaults to "mymemory" when primary is "google")
  const rawFallback = process.env.TRANSLATION_FALLBACK_PROVIDER;
  const fallbackType = (
    rawFallback !== undefined
      ? rawFallback
      : providerType === "google"
        ? "mymemory"
        : "none"
  )
    .toLowerCase()
    .trim();

  if (!fallbackType || fallbackType === "none" || fallbackType === providerType || fallbackType === "mock") {
    return primary;
  }

  const fallback = buildSingleProvider(fallbackType);
  if (!fallback) {
    return primary;
  }

  return new FallbackTranslationProvider([primary, fallback]);
};

/**
 * Service to translate comment with caching on the comment document
 */
export const translateCommentWithCache = async (comment, targetLang) => {
  if (!comment || !comment.commentbody) {
    throw new Error("Invalid comment data for translation.");
  }

  const normalizedTargetLang = (targetLang || "en").toLowerCase().trim();
  const detectedInfo = detectLanguageInfo(comment.commentbody);

  // 1. Check Cache: If comment has cached translation for targetLang and comment wasn't edited since
  if (comment.translations && comment.translations.has(normalizedTargetLang)) {
    const cached = comment.translations.get(normalizedTargetLang);
    if (cached && cached.text) {
      // Invalidate old stale mock translations (e.g. "[English] നല്ലത്" or provider: "mock")
      const activeProviderType = (process.env.TRANSLATION_PROVIDER || "google").toLowerCase().trim();
      const isStaleMock =
        (cached.provider === "mock" || /^\[.*?\]\s/.test(cached.text)) &&
        activeProviderType !== "mock";

      const isStillFresh =
        !isStaleMock &&
        (!comment.editedAt || new Date(comment.editedAt) <= new Date(cached.translatedAt));

      if (isStillFresh) {
        return {
          translatedText: cached.text,
          targetLang: normalizedTargetLang,
          originalLanguage: comment.originalLanguage || detectedInfo.code,
          provider: cached.provider || "cache",
          fromCache: true,
        };
      }
    }
  }

  // 2. Fetch Translation from active provider (+ fallback chain)
  const provider = getTranslationProvider();
  // If originalLanguage is missing or only an uncertain Latin fallback ("en"),
  // pass "auto" so providers supporting auto-detection accurately detect source language.
  const storedLang = comment.originalLanguage;
  const sourceLang =
    storedLang && !(storedLang === "en" && !detectedInfo.confident)
      ? storedLang
      : "auto";

  const result = await provider.translate(comment.commentbody, normalizedTargetLang, sourceLang);

  // Never persist mock translations in production
  if (process.env.NODE_ENV === "production" && result.provider === "mock") {
    throw new TranslationServiceError("Translation service unavailable in production.", {
      statusCode: 503,
      code: "TRANSLATION_UNCONFIGURED",
      isConfigError: true,
      internalMessage: "Blocked mock provider output in production",
    });
  }

  // 3. Cache translation on comment document (atomic save without touching commentbody)
  if (!comment.translations) {
    comment.translations = new Map();
  }

  comment.translations.set(normalizedTargetLang, {
    text: result.translatedText,
    provider: result.provider || "google",
    translatedAt: new Date(),
  });

  await comment.save();

  const resolvedOriginalLang =
    result.detectedSourceLang && result.detectedSourceLang !== "auto"
      ? result.detectedSourceLang
      : storedLang || detectedInfo.code;

  return {
    translatedText: result.translatedText,
    targetLang: normalizedTargetLang,
    originalLanguage: resolvedOriginalLang,
    provider: result.provider,
    fromCache: false,
  };
};
