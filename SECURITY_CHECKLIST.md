# قائمة التحقق الأمني الشاملة — Al-Rally (ورشة الفلك)

توثيق دقيق لحالة كل قاعدة من قواعد الأمان (OWASP Top 10 / ASVS) مقارنةً بالمعمارية الفعلية للتطبيق (**React + Vite + TypeScript** على **Vercel**، و**Firebase Auth + Cloud Firestore + Cloud Functions TypeScript**).

> **ملاحظة معمارية مهمة:** القائمة الأصلية تفترض معمارية خادم تقليدي (`Express/SQL/Docker/Nginx`)، بينما تطبيق **الرالي** يعتمد على **Firebase + Vercel** حسب خطة المراحل المعتمدة (`Al-Rally_Ark_Store_Staged_Build_Prompts_05e1b40f.pdf`).

---

## القواعد غير القابلة للتفاوض (Non-Negotiable Rules)

| # | القاعدة | الحالة | التفاصيل ومكان التنفيذ |
|---|---|---|---|
| 1 | عدم الوثوق بالمتصفح أبداً | **Done** | الأسعار والمخزون والأرصدة والإجمالي ومفتاح `idempotencyKey` تُتحقق وتُحسب على الخادم فقط داخل `functions/src/handlers/orders.ts` و`admin.ts`. |
| 2 | فصل الواجهة عن الكتابة في قاعدة البيانات | **Done** | الكتابة المباشرة من المتصفح **ممنوعة 100%** في `firestore.rules`. القراءة المباشرة محصورة في مستندات الفريق المملوكة والكتالوج النشط (مع عزل `codeHash` في `private/security`). |
| 3 | أقل صلاحية ممكنة (Least Privilege) | **Done** | قواعد `firestore.rules` تعتمد deny-by-default، والفريق يقرأ بياناته فقط، والأدمن محصور بـ `role == 'admin'`. |
| 4 | الرفض الافتراضي (Deny by Default) | **Done** | `match /{document=**} { allow read, write: if false; }` في `firestore.rules` + `requireAdmin` / `requireTeam` في `functions/src/lib/validators.ts`. |
| 5 | منع بناء الاستعلامات بدمج النصوص | **Done** | Firestore SDK فقط مع تحقق Zod `.strict()` (`DocIdSchema` يمنع `/` و`..`). |
| 6 | لا اختصارات أمنية | **Done** | لا توجد TODOs أمنية أو مفاتيح مكشوفة أو تجاوزات. |
| 7 | رسائل خطأ عامة ومنع تسجيل الأسرار | **Done** | رسالة وزمن موحدان للدخول في `functions/src/handlers/auth.ts`، ومعالج مركزي `runSafely` في `functions/src/index.ts` مع `requestId`. |
| 8 | تعليقات تشرح سبب القرارات الأمنية | **Done** | موثق في `docs/data-model.md`، `security_spec.md`، `walkthrough.md`، وملفات `functions/src/`. |

---

## حالة المراحل (Stages 1–6 Completed)

- **المرحلة 1 (هيكل المشروع والأسرار)**: **Done** — فصل `/src` و`/functions`، `.gitignore` محكم، `.env.example` خالٍ من أسرار الخادم، `getTeamCodePepper()` يرفض التشغيل عند غياب `TEAM_CODE_PEPPER`، وlockfiles مثبّتة.
- **المرحلة 2 (قاعدة البيانات والقواعد)**: **Done** — `firestore.rules` تمنع أي كتابة من العميل، فهارس `firestore.indexes.json` متطابقة، اتصال TLS مُدار، والنسخ الاحتياطي وتصدير CSV مجدول في **Stage 10**.
- **المرحلة 3 (أمان الخادم والترويسات)**: **Done** — ترويسات `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `X-XSS-Protection: 0`, و`Content-Security-Policy` صارم (`script-src 'self'`) في `vercel.json`؛ منع تزييف `X-Forwarded-For` في `extractClientIp` بتفضيل IP المنصة الموثق ثم الطرف الأيمن؛ Rate limiting بالذاكرة + قفل `rateLimits`؛ وتحقق `zod` صارم مع حصر `imageUrl` على `https://`.
- **المرحلة 4 (المصادقة والجلسات)**: **Done** — رموز الفرق HMAC-SHA256 فقط، توكن Firebase مخصص في IndexedDB، حراس مسارات `TeamRouteGuard` و`AdminRouteGuard` بدون أي رابط عام للوحة المشرف، وتنظيف الجلسة ومفاتيح الدفع عند الخروج.
- **المرحلة 5 (التفويض والكتالوج والحمولة)**: **Done** — تصفية `sanitizeImageUrl` لروابط الصور ومنع `javascript:`/`data:`، التحقق الفوري من الأسعار والمخزون من الخادم عند فتح السلة، ومنع XSS (لا `dangerouslySetInnerHTML`).
- **المرحلة 6 (الدفع والتأكيد وسجل الطلبات)**: **Done** — مفتاح `idempotencyKey` (UUID) محفوظ في الذاكرة و`sessionStorage` ويُعاد استخدامه لكل إعادة محاولة ولا يتجدد إلا بعد نجاح الطلب أو تغيّر الحمولة؛ حماية من النقر المزدوج (`inFlightRef` + تعطيل فوري)؛ إعادة محاولة ذكية بمعدل أقصاه 3 محاولات وتوقف فوري عند `resource-exhausted`؛ استخدام `{ replace: true }` على شاشة التأكيد لمنع تكرار الطلب عند التحديث أو زر الرجوع؛ وقائمة طلبات حية محدودة بأحدث 20 طلباً + سجل نقاط غير حي بواقع 20 لكل صفحة.

## متطلبات متبقية للمراحل 8–10 (قبل الإطلاق)
1. **Stage 8**: تفعيل حساب الأدمن (`role=admin`) ولوحة الإدارة، واتخاذ قرار حول **TOTP MFA** لحساب المشرف.
2. **Stage 9**: تشغيل حزمة اختبارات الضغط والتلاعب الشاملة (50 مستخدم متزامن + مصالحة الرصيد والمخزون).
3. **Stage 10**: ضبط `ALLOWED_ORIGINS` لرابط الإنتاج الفعلي، تفعيل `App Check` وتنبيهات الميزانية والنسخ الاحتياطي.
