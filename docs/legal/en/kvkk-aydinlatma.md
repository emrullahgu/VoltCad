---
id: kvkk-aydinlatma
title: Privacy Notice (KVKK)
version: 0.2.0
status: taslak
kind: notice
requires: signup, checkout
effective: [to be set after lawyer approval]
order: 40
---

> **DRAFT (TASLAK) — lawyer approval required.** This is a technical template, not legal advice. Translation for information only; the Turkish text governs.

# Privacy Notice on the Processing of Personal Data {#kvkk-aydinlatma}

Under art. 10 of the Turkish Personal Data Protection Law No. 6698 ("KVKK"), {{sirket.unvan}} informs you as data controller. This notice is for information; it does not require consent. Processing that requires explicit consent is asked separately, item by item, in the [Explicit Consent Text](legal:acik-riza).

## 1. Data controller {#veri-sorumlusu}

{{sirket.unvan}} · {{sirket.adres}} · MERSIS {{sirket.mersis}} · {{sirket.eposta}}

## 2. The application itself {#uygulama}

The VoltCAD desktop and web application processes your drawings and project data **on your device**. No telemetry or crash reports are sent. If a feature wants to send data, your permission is asked first, a preview is shown before every transfer and the transfer is written to the audit log on your device (PRIVACY command). The drawing lock file (.vclock) contains your user and computer name; if you share the file, this information is shared too.

## 3. What we process, why, and on which legal basis {#veriler}

| Data | Purpose | Legal basis (KVKK art. 5) |
|---|---|---|
| Name, e-mail, password hash | Account and sign-in | Conclusion and performance of a contract (5/2-c) |
| Billing details, order history | Invoicing, tax obligations | Legal obligation (5/2-ç), contract (5/2-c) |
| Turkish identity number, phone (only when paying with {{hizmet.odemeTr}}) | Customer details required by the payment institution, e-Archive document | Performance of a contract (5/2-c), legal obligation (5/2-ç) |
| Device fingerprint (activation) | Entitlement token, seat limit | Performance of a contract (5/2-c) |
| Support correspondence | Support service | Performance of a contract (5/2-c) |
| Files you upload to cloud storage (encrypted on your device; we cannot see their content or name) | Storage and sharing | Performance of a contract (5/2-c) |
| What cloud storage sees: account and team id, folder memberships, file size, save time | Quota, access rights, versioning | Performance of a contract (5/2-c) |
| Legal text acceptance records (version, content digest, time; for orders the order number and the details in the contract) | Evidence | Establishing and protecting a right (5/2-e) |
| Security log (type of action, time, shortened IP address) | Account security, preventing abuse | Legitimate interest (5/2-f) |
| Trial mark: keyed digest of the e-mail address of a deleted account and whether the trial was extended | Preventing the trial from being repeated by deleting and reopening the account | Legitimate interest (5/2-f) |
| Commercial message preference | Campaign announcements | Explicit consent (5/1) |

Your card details are entered on the payment institution's page and never reach us.

## 4. Transfers {#aktarim}

Your data is transferred, only for the purposes above, to payment institutions ({{hizmet.odemeTr}}, {{hizmet.odemeYurtdisi}}), the e-Archive / e-Invoice integrator, hosting and e-mail providers and authorities entitled by law. Transfers to providers with servers abroad fall under KVKK art. 9 (as amended by Law No. 7499) and are made with appropriate safeguards (standard contract) or your explicit consent. [LAWYER: provider list, countries and Board notification.]

## 5. Method of collection {#yontem}

Data is collected electronically through the application, the website and the payment page, from the information you enter.

## 6. Retention {#saklama}

Invoices and accounting records are kept for {{hizmet.saklamaYil}} years under tax law; account data is kept while your account is open and for [LAWYER: period] after it is closed. When the period ends, data is erased, destroyed or anonymised under the retention and destruction policy.

**When you delete your account:** the account record, devices, sessions and your personal projects in cloud storage (with their share links) are erased. If cloud storage is not running at that moment, the erasure request is repeated until it arrives. Projects in team folders belong to the team; your identity in those records is replaced with an alias. Renewal of a running subscription is stopped. Your identity in the security log is replaced with an alias. The following are not erased:

- invoice, payment and order acceptance records: for the statutory period above,
- if you used the trial, the trial mark: for **1 year** after deletion, then erased automatically. Your e-mail address cannot be recovered from it.

## 7. Your rights (KVKK art. 11) {#haklar}

You have the right to learn whether your data is processed, request information, learn whether it is used for its purpose, know the third parties it is transferred to, request correction and erasure, request that these actions be notified to recipients, object to results of automated analysis and claim compensation. Send requests to {{hizmet.kvkkBasvuruEposta}} or to the registered e-mail address {{sirket.kep}}. Requests are answered free of charge within 30 days at the latest.

---

Version history: 0.2.0 — trial mark (1 year), cloud storage metadata, scope of acceptance records and what happens after account deletion added (awaiting lawyer approval). 0.1.0 — first technical template (awaiting lawyer approval).
