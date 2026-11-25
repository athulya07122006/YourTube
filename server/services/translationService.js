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
 * @param {string} text
 * @returns {string} Language code (e.g. "en", "ml", "hi", "ta", "es", "fr")
 */
export const detectLanguage = (text) => {
  if (!text || typeof text !== "string") return "en";

  const cleanText = text.trim();
  if (!cleanText) return "en";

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

  // If at least 2 characters matched a specific script, return it
  if (detectedCode && maxCount >= 2) {
    return detectedCode;
  }

  // Latin script language heuristics
  const lower = cleanText.toLowerCase();

  // Spanish indicators
  if (/[áéíóúñ¿¡]/.test(cleanText) || /\b(el|la|los|las|de|que|es|en|por|con|para|bueno|gracias)\b/.test(lower)) {
    return "es";
  }

  // French indicators
  if (/[àâçéèêëîïôûù]/.test(cleanText) || /\b(le|la|les|des|un|une|est|et|que|dans|merci|tres)\b/.test(lower)) {
    return "fr";
  }

  // German indicators
  if (/[äöüß]/.test(cleanText) || /\b(der|die|das|und|ist|nicht|mit|sehr|danke)\b/.test(lower)) {
    return "de";
  }

  return "en";
};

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

/**
 * Google Translation Provider
 * Supports official Google Cloud Translation API v2 when GOOGLE_TRANSLATE_API_KEY is configured,
 * and seamlessly provides full multilingual translation for 100+ languages (Malayalam, Hindi,
 * Tamil, Telugu, English, etc.) via the high-availability Google Translate engine.
 */
export class GoogleTranslateProvider extends TranslationProvider {
  constructor(apiKey) {
    super();
    this.apiKey = apiKey || "";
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
    const cleanSourceLang = (!sourceLang || sourceLang === "auto") ? "auto" : sourceLang.toLowerCase().trim();

    // 1. If an official Google Cloud API Key is configured, attempt Cloud Translation API v2
    if (this.apiKey) {
      try {
        const url = `https://translation.googleapis.com/language/translate/v2?key=${this.apiKey}`;
        const payload = {
          q: text,
          target: cleanTargetLang,
          format: "text",
          ...(cleanSourceLang !== "auto" ? { source: cleanSourceLang } : {}),
        };

        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (response.ok) {
          const data = await response.json();
          const translationResult = data.data?.translations?.[0];
          if (translationResult?.translatedText) {
            return {
              translatedText: decodeHtmlEntities(translationResult.translatedText),
              detectedSourceLang: translationResult.detectedSourceLanguage || cleanSourceLang,
              provider: "google-cloud",
            };
          }
        } else {
          const errorText = await response.text();
          console.warn(`[GoogleTranslateProvider] Official Cloud API returned status ${response.status}: ${errorText}. Falling back to standard Google Translate engine.`);
        }
      } catch (err) {
        console.warn(`[GoogleTranslateProvider] Official Cloud API request error: ${err.message}. Falling back to standard Google Translate engine.`);
      }
    }

    // 2. High-availability Google Translate engine (handles 100+ languages without requiring paid credentials)
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(cleanSourceLang)}&tl=${encodeURIComponent(cleanTargetLang)}&dt=t&q=${encodeURIComponent(text)}`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Google Translate Error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();

    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      throw new Error("Invalid translation response structure received from Google Translate service.");
    }

    const translatedText = data[0]
      .filter((segment) => Boolean(segment && segment[0]))
      .map((segment) => segment[0])
      .join("");

    const detectedSource = data[2] || (cleanSourceLang !== "auto" ? cleanSourceLang : detectLanguage(text));

    return {
      translatedText: decodeHtmlEntities(translatedText),
      detectedSourceLang: detectedSource,
      provider: "google",
    };
  }
}

/**
 * LibreTranslate Provider (Open Source self-hostable or cloud)
 */
export class LibreTranslateProvider extends TranslationProvider {
  constructor(baseUrl, apiKey) {
    super();
    this.baseUrl = baseUrl || "https://libretranslate.com";
    this.apiKey = apiKey || "";
  }

  async translate(text, targetLang, sourceLang = "auto") {
    const url = `${this.baseUrl}/translate`;
    const payload = {
      q: text,
      source: sourceLang,
      target: targetLang,
      format: "text",
      ...(this.apiKey ? { api_key: this.apiKey } : {}),
    };

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`LibreTranslate Error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();
    return {
      translatedText: decodeHtmlEntities(data.translatedText),
      detectedSourceLang: data.detectedLanguage?.language || sourceLang,
      provider: "libretranslate",
    };
  }
}

/**
 * Provider Factory
 */
export const getTranslationProvider = () => {
  const providerType = (process.env.TRANSLATION_PROVIDER || "google").toLowerCase().trim();

  if (providerType === "mock") {
    return new MockTranslationProvider();
  }

  if (providerType === "google") {
    return new GoogleTranslateProvider(process.env.GOOGLE_TRANSLATE_API_KEY);
  }

  if (providerType === "libre") {
    return new LibreTranslateProvider(
      process.env.LIBRETRANSLATE_URL,
      process.env.LIBRETRANSLATE_API_KEY
    );
  }

  if (!providerType && process.env.NODE_ENV === "test") {
    return new MockTranslationProvider();
  }

  // If set to an unrecognized provider
  if (providerType && providerType !== "google") {
    return {
      translate: async () => {
        const error = new Error(
          `Translation provider '${providerType}' is not supported or not configured. Set TRANSLATION_PROVIDER=google in server/.env.`
        );
        error.isConfigError = true;
        throw error;
      },
    };
  }

  // Default to Google Translate
  return new GoogleTranslateProvider(process.env.GOOGLE_TRANSLATE_API_KEY);
};

/**
 * Service to translate comment with caching on the comment document
 */
export const translateCommentWithCache = async (comment, targetLang) => {
  if (!comment || !comment.commentbody) {
    throw new Error("Invalid comment data for translation.");
  }

  const normalizedTargetLang = (targetLang || "en").toLowerCase().trim();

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
          originalLanguage: comment.originalLanguage || detectLanguage(comment.commentbody),
          provider: cached.provider || "cache",
          fromCache: true,
        };
      }
    }
  }

  // 2. Fetch Translation from active provider
  const provider = getTranslationProvider();
  const sourceLang = comment.originalLanguage || detectLanguage(comment.commentbody);

  const result = await provider.translate(comment.commentbody, normalizedTargetLang, sourceLang);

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

  return {
    translatedText: result.translatedText,
    targetLang: normalizedTargetLang,
    originalLanguage: result.detectedSourceLang || sourceLang,
    provider: result.provider,
    fromCache: false,
  };
};
