# SES go-live

## What actually happened (2026-12-19) — read this before the plan below, which is the original and is out of date

- Went live as **`noreply@easystones.com`** straight away (the IAM policy already allowed it; the `krish@` step was skipped).
- The 5 DNS records were added in GoDaddy. MAIL FROM went green about a minute after re-submitting `put-email-identity-mail-from-attributes`;
  DKIM stayed **FAILED** (SES stops checking after 72 h and the records had not existed for six weeks) until
  `put-email-identity-dkim-signing-attributes --signing-attributes-origin AWS_SES --signing-attributes NextSigningKeyLength=RSA_2048_BIT`
  restarted it; it kept the same three tokens and went green in about a minute, so no DNS change was needed.
- A direct SES test to Outlook passed `spf`, `dkim` (easystones.com and amazonses.com), `dmarc`, `compauth=pass`.
- **The Render variables alone did nothing**: the API runs on Lambda and reads `easy-surfaces/prod/app`. The fix was (1) aws-infra
  `email.lambdaSend` so the Lambda roles may send (a role, not Render's IAM user, signs the call), (2) the two `SES_*` keys in that
  secret, (3) a redeploy of the Lambdas from a clean checkout so they cold-start, (4) `sandboxRecipients`, because in the SES sandbox
  IAM is checked on the recipient identity too. Prod has no email stack (one identity per account and region; dev and prod share them).
- Confirmed in the `ops` Lambda's log: `Email sent via SES to krish@easystones.com` (10:41 UTC).
- **Production access requested 2026-12-19** (transactional, website https://easystones.com, status PENDING; AWS usually answers within a day). Until it is approved, an unverified recipient goes out through Gmail. After approval: set `email.lambdaSend.sandboxRecipients: false` in aws-infra `prod.yaml`, redeploy the api stack, and test a send to a personal Gmail.

---

# Original plan: Friday 2026-12-04

Goal: app email goes out through Amazon SES from `krish@easystones.com` with DKIM and SPF passing, Gmail stays the backup.
Later: swap the sender to `noreply@easystones.com` (see the end).

State going in (verified from the repo, 2026-12-01):
- aws-infra `email` stack is deployed in dev (account 533848567248, us-east-2) and verifies the domain `easystones.com` with Easy DKIM plus MAIL FROM `mail.easystones.com`.
- `dev.yaml` has `verifiedAddress: krish@easystones.com`, and the send policy already allows that address. No infra change needed.
- The app (`sendEmail`) tries SES, then Gmail. Render has no `SES_*` set, so it sends via Gmail today.
- Owner now has access to the easystones.com DNS (GoDaddy).

Before you start: you need GoDaddy DNS access and an AWS login (console, or the CLI in your own terminal) for account 533848567248 in us-east-2, plus Render access. The Claude session has no AWS CLI or credentials.

## 1. Read the DNS values (5 min)
Console: SES (us-east-2) -> Identities -> `easystones.com` -> Authentication tab.
Or CloudFormation -> stack `easy-surfaces-dev-email` -> Outputs.
Write down:
- `DkimRecord1`, `DkimRecord2`, `DkimRecord3` (each `CNAME <token>._domainkey -> <token>.dkim.amazonses.com`)
- `MailFromMx`, `MailFromSpf`
- `ConfigurationSetName` (this becomes `SES_CONFIGURATION_SET`)
- `FromAddress` (should read `krish@easystones.com`)

## 2. Add 5 records in GoDaddy -> easystones.com -> DNS (15 min)
| Type | Name (host) | Value |
|---|---|---|
| CNAME | `<token1>._domainkey` | `<token1>.dkim.amazonses.com` |
| CNAME | `<token2>._domainkey` | `<token2>.dkim.amazonses.com` |
| CNAME | `<token3>._domainkey` | `<token3>.dkim.amazonses.com` |
| MX | `mail` | `feedback-smtp.us-east-2.amazonses.com`, priority 10 |
| TXT | `mail` | `v=spf1 include:amazonses.com ~all` |

Rules:
- GoDaddy appends `.easystones.com` itself. Enter the host without it.
- **Do not touch** the apex SPF (`include:spf.protection.outlook.com -all`), the DMARC record, or any existing MX. Company mail runs on Microsoft 365.
- If `mail` already has records, stop and look first.

## 3. Wait for SES to verify (minutes to a few hours)
SES console -> `easystones.com`: Identity status **Verified**, DKIM **Successful**, Custom MAIL FROM **Successful**.
Don't continue until all three are green.

Check from a terminal if you like:
```
dig +short CNAME <token1>._domainkey.easystones.com
dig +short MX mail.easystones.com
dig +short TXT mail.easystones.com
```

## 4. Set Render env vars (5 min)
- `SES_FROM_EMAIL=krish@easystones.com`
- `SES_CONFIGURATION_SET=<ConfigurationSetName from step 1>`

Render redeploys on save. Confirm it's up with `/api/health` (`commit` should match what's deployed).

## 5. Send a test and read the headers (10 min)
Send something that goes through `sendEmail` to an Outlook / Microsoft 365 address, such as a Selection Sheet email to yourself or the Send Notification screen's email path.
Pass looks like:
- No "via amazonses.com", no "unverified sender" banner.
- "Show original" / message headers: `dkim=pass header.d=easystones.com`, `spf=pass` (smtp.mailfrom `mail.easystones.com`).
- The sender name reads "Easy Surfaces".
- Render logs show no "SES failed ... trying Gmail" line.

If it fails: Render logs show which of SES / Gmail failed. While SES is in its sandbox it refuses recipients that aren't verified, and Gmail then sends them. That is the expected fallback, not a bug.

## 6. Request SES production access (10 min, then SES reviews it)
SES console -> Account dashboard -> Request production access.
- Mail type: transactional.
- Website: the app's address.
- Use case: staff notifications (daily reports, selection sheets, receipt reminders, supplier mail) and some customer-facing selection sheets. Recipients are staff, customers and suppliers who already work with the company.
- How you handle bounces and complaints: the stack's configuration set suppresses bounces and complaints, and CloudWatch alarms fire at the rate thresholds.
Until it is approved, Gmail covers any recipient SES refuses.

## 7. After approval
- Re-run the step 5 test against a non-verified recipient (a personal Gmail) and confirm it went via SES.
- Update `CLAUDE.md` ("Email: Amazon SES first") and the `email-delivery-setup` memory with the date it went live.

## Rollback
Remove `SES_FROM_EMAIL` from Render. The app goes back to Gmail only. DNS records can stay.

## Later: noreply@easystones.com
1. The Microsoft 365 admin creates the `noreply@` shared mailbox.
2. aws-infra `config/environments/dev.yaml`: `email.verifiedAddress: noreply@easystones.com`, then `make deploy ENV=dev` (the policy is allowed to send as the domain address and the verified one).
3. Click the verification link that arrives in the shared mailbox. With the domain verified by DKIM this may not even be needed; check SES.
4. Render: `SES_FROM_EMAIL=noreply@easystones.com`.
5. Tell staff that replies no longer reach you.

## Not covered by this plan
- DMARC stays `p=none`. Tightening it is a separate decision.
- The Lambda move (still blocked on the NAT gateway and the production RDS size).
