# Google AI Studio Gemini caller authorization (EN / TR)

## English

Google AI Studio supplies its `GEMINI_API_KEY` as a server-side secret for the app. This is Gemini API quota for the app owner; it is not Gemini consumer subscription access, and it does not identify or authorize the person calling TermForge. Keep that key in AI Studio Secrets and in server-side code only.

TermForge's Gemini, Discover, and Writing QA API routes also require independent caller authorization. Configure two server-side secrets in the AI Studio app's **Settings > Secrets**:

1. `TERMFORGE_EXTERNAL_AI_ENABLED` = `true`
2. `TERMFORGE_AI_ACCESS_TOKEN` = a new high-entropy random value used only as TermForge's caller token.

Restart/reload the app after applying secrets. In TermForge **Settings > AI Control Center**, enter the same caller token into the caller access field. Do not use the Gemini API key for this field. The caller token is not a provider key and does not replace the managed `GEMINI_API_KEY`.

If AI Studio does not inject the custom secrets into the server process, or the caller token is not configured, external calls remain disabled. Do not restore any environment-based caller-auth bypass. Keep the app private unless each exposed route has appropriate caller access controls. AI Studio warns that shared or deployed app requests count against the owner's API usage limits and paid model costs may apply. TermForge will show Gemini API usage as separate from ChatGPT plan usage.

## Türkçe

Google AI Studio, uygulama için `GEMINI_API_KEY` değerini sunucu tarafında bir gizli değişken olarak sağlar. Bu anahtar uygulama sahibinin Gemini API kotasını kullanır; Gemini tüketici aboneliği erişimi değildir ve TermForge'u çağıran kişiyi tanımlamaz veya yetkilendirmez. Anahtarı AI Studio Secrets içinde ve yalnızca sunucu tarafı kodda tutun.

TermForge'un Gemini, Discover ve Writing QA API uç noktaları ayrıca bağımsız çağıran yetkilendirmesi ister. AI Studio uygulamasında **Settings > Secrets** bölümüne iki sunucu tarafı gizli değişken ekleyin:

1. `TERMFORGE_EXTERNAL_AI_ENABLED` = `true`
2. `TERMFORGE_AI_ACCESS_TOKEN` = yalnızca TermForge çağıran anahtarı olarak kullanılacak, yüksek entropili yeni rastgele bir değer.

Gizli değişkenleri uyguladıktan sonra uygulamayı yeniden başlatın/yenileyin. TermForge **Settings > AI Control Center** bölümüne aynı çağıran anahtarını girin. Bu alana Gemini API anahtarını yazmayın. Çağıran anahtarı sağlayıcı anahtarı değildir ve yönetilen `GEMINI_API_KEY` değerinin yerine geçmez.

AI Studio özel gizli değişkenleri sunucu sürecine aktaramazsa veya çağıran anahtarı yapılandırılmamışsa harici çağrılar kapalı kalır. Ortam değişkenlerine dayalı çağıran doğrulama istisnasını geri getirmeyin. Herkese açık rotalar uygun çağıran erişim kontrollerine sahip değilse uygulamayı özel tutun. AI Studio, paylaşılan veya dağıtılan uygulamaların isteklerinin sahibin API kullanım sınırlarına dahil olduğunu ve ücretli modellerin maliyet oluşturabileceğini belirtir. TermForge, Gemini API kullanımını ChatGPT plan kullanımından ayrı gösterir.
