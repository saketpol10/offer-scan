# OfferScan

AI-powered job offer analyzer. Paste any offer letter or employment contract and get an instant plain-English breakdown of non-competes, IP grabs, equity traps, arbitration clauses, and more — before you sign.

**Live site:** https://offer-scanner.vercel.app

---

## Features

- Paste offer letter text or upload a PDF / TXT file
- AI analysis powered by GPT-OSS 120B via Groq
- Flags clauses by severity: High / Medium / Low
- Plain-English explanations + what you can negotiate
- Lists safe/standard clauses too
- Rate limited to 5 analyses per hour per IP (via Upstash Redis)
- No login, no storage, completely free

## What it flags

- Non-compete clauses (scope, duration, geography)
- IP assignment (ownership of side projects and personal work)
- Moonlighting and outside work restrictions
- Equity and vesting terms (cliffs, acceleration, clawbacks)
- At-will termination and severance
- Sign-on and performance bonus clawback provisions
- Arbitration clauses (waiving right to sue in court)
- Non-solicitation restrictions
- Relocation clawbacks and reimbursement requirements
- Jurisdiction and governing law

## Stack

- **Framework:** Next.js 16 (App Router)
- **AI:** Groq API — `openai/gpt-oss-120b`
- **Rate limiting:** Upstash Redis
- **Styling:** Tailwind CSS
- **PDF parsing:** pdf-parse
- **Infrastructure:** Terraform (Vercel provider)
- **Deployment:** Vercel

## Running locally

1. Clone the repo

```bash
git clone https://github.com/saketpol10/offer-scan.git
cd offer-scan
```

2. Install dependencies

```bash
npm install
```

3. Create `.env.local` — copy the example and fill in your keys

```
GROQ_API_KEY=              # console.groq.com — free
KV_REST_API_URL=           # Upstash Redis REST URL (UPSTASH_REDIS_REST_URL also works)
KV_REST_API_TOKEN=         # Upstash Redis REST token (UPSTASH_REDIS_REST_TOKEN also works)
```

If the Redis variables are missing or Redis is unreachable, the app still works; rate limiting is simply skipped.

4. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Changing the AI model

Set the `GROQ_MODEL` environment variable (in `.env.local` locally, or in your Vercel project settings). If unset, it defaults to `openai/gpt-oss-120b`:

```
GROQ_MODEL=openai/gpt-oss-20b
```

| Model | Speed | Best for |
|---|---|---|
| `openai/gpt-oss-120b` | Medium | Best quality (default) |
| `openai/gpt-oss-20b` | Fast | Quick checks |

Groq retires models periodically; see [console.groq.com/docs/models](https://console.groq.com/docs/models) for the current list.

## Infrastructure (Terraform)

The Vercel project and its non-Redis environment variables are managed as code (the Redis variables are owned by the Marketplace integration). See `terraform/terraform.tfvars.example` for required variables.

```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars  # fill in your values
terraform init
terraform plan -var-file=terraform.tfvars
terraform apply -var-file=terraform.tfvars
```

## Deploying to Vercel

```bash
npm install -g vercel
vercel login
vercel --prod
```

Add `GROQ_API_KEY` in your Vercel project under **Settings → Environment Variables**, then provision Redis for rate limiting through the Vercel Marketplace, which sets the `KV_REST_API_*` variables automatically:

```bash
vercel integration add upstash/upstash-kv --billing-plan free
```

## Disclaimer

OfferScan is for informational purposes only and does not constitute legal advice. For important or high-value contracts, consult a licensed employment attorney.
