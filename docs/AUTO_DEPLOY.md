# Deploying to AWS from GitHub (`.github/workflows/deploy-aws.yml`)

Every push to `main` runs, in order: `npm run lambda:verify` → `lambda-deploy.ts --all` (prod) → `lambda-seeds.ts`
(check mode: grants new permissions, applies no migration) → `npm run site:release -- --ref <the pushed commit>`.
It is the same as doing it by hand from the Mac; the scripts are unchanged. One deploy runs at a time and is never cut
short; a push made during a deploy waits and then deploys the newest commit. Pushes that change only `*.md` or `docs/`
deploy nothing.

**It does nothing on a push until the repository variable `AUTO_DEPLOY` is `on`.** Actions → Deploy to AWS → Run
workflow deploys `main` on demand (everything, only the Lambdas, or only the site) whatever that variable says.

Not done by the workflow: database migrations (still `npm run pg:migrate -- --apply` before the push), aws-infra CDK
deploys, Render, and the iPhone app.

## Why an access key and not OIDC

GitHub's keyless sign-in (OIDC) needs an IAM OIDC provider in the account, and the organisation's service control
policy denies `iam:CreateOpenIDConnectProvider` (aws-infra `config/environments/prod.yaml`, `cicd.githubOidc`, the first
prod deploy failed on it on 2026-11-12). So the workflow signs in with an access key for a user that can do only these
deploys. If the organisation ever allows the provider: create a role trusted by `repo:Maruthi2702/Easy-Stones-Website:environment:prod`
with the same policy, set the variable `AWS_DEPLOY_ROLE_ARN` to it and delete the two key secrets; the workflow then
uses the role.

## Setup (once)

1. **AWS → IAM → Users → Create user** `github-deploy-easy-stones`, no console access.
2. On that user: **Add permissions → Create inline policy → JSON**, paste the policy below, name it `deploy-prod`.
3. On that user: **Security credentials → Create access key → "Application running outside AWS"**. Keep the two values
   for step 5. (If IAM refuses step 1 or 3, the organisation's policy blocks it too: stop and say so.)
4. **GitHub → the repository → Settings → Environments → New environment** `prod`. Under *Deployment branches and
   tags* choose *Selected branches* and add `main`, so nothing but `main` can use its secrets.
5. In the `prod` environment, **Add environment secret** for each:
   - `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` — from step 3
   - `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAP_ID` — the same values as in the Mac's `.env`
6. **Actions → Deploy to AWS → Run workflow** (branch `main`, *everything*). Watch it go green; `/api/health` on the
   site should show the commit.
7. When that run is good, **Settings → Secrets and variables → Actions → Variables → New repository variable**
   `AUTO_DEPLOY` = `on`. From then on every push to `main` deploys. Set it to `off` to stop.

## The policy (account 533848567248, us-east-2)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "LambdaCode",
      "Effect": "Allow",
      "Action": [
        "lambda:GetFunction",
        "lambda:GetFunctionConfiguration",
        "lambda:UpdateFunctionCode",
        "lambda:PublishVersion",
        "lambda:GetAlias",
        "lambda:UpdateAlias"
      ],
      "Resource": "arn:aws:lambda:us-east-2:533848567248:function:easy-surfaces-prod-*"
    },
    {
      "Sid": "StartupSeeds",
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": "arn:aws:lambda:us-east-2:533848567248:function:easy-surfaces-prod-jobs"
    },
    {
      "Sid": "StageLambdaZips",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::cdk-hnb659fds-assets-533848567248-us-east-2/lambda-deploy/*"
    },
    {
      "Sid": "SiteFiles",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::easy-surfaces-prod-website-site-533848567248-us-east-2/*"
    },
    {
      "Sid": "SiteList",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::easy-surfaces-prod-website-site-533848567248-us-east-2"
    }
  ]
}
```

What each part is for: `lambda-deploy.ts` stages each zip in the CDK assets bucket under `lambda-deploy/` (Lambda reads
it from there with the caller's rights, hence `GetObject`), updates the code, publishes a version and moves the `live`
alias; `lambda-seeds.ts` invokes the jobs function; `frontend-deploy.ts` uploads the site and `--prune` lists and deletes
files older than two weeks. No CloudFront call is made (nothing is invalidated).

## When it fails

- **Verify failed**: nothing was deployed. Fix the code.
- **Lambdas failed** "a canary is running": finish it with `--promote` or `--rollback`, then *Run workflow*.
  Any other Lambda failure: the site is not released; rerun the job (an `EPIPE` upload error is usually a retry).
- **Start-up seeds** shows a warning: read its log. "migrations pending" means a migration was not applied before the push.
- **Site failed** after uploading: the log names the live check that failed; roll back by running
  `npm run site:release -- --ref <previous commit>` on the Mac.
- Rolling back the Lambdas: `LAMBDA_ENV=prod node scripts/lambda-deploy.ts --module <name> --rollback`, per module.
