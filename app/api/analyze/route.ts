import Groq from "groq-sdk";
import { NextRequest, NextResponse } from "next/server";
import { trace, SpanStatusCode } from "@opentelemetry/api";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const ratelimit = new Ratelimit({
  redis: Redis.fromEnv(),
  limiter: Ratelimit.slidingWindow(5, "1 h"), // 5 requests per hour per IP
  analytics: true,
  prefix: "contract-scanner",
});

function getClient() {
  return new Groq({ apiKey: process.env.GROQ_API_KEY });
}

const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const SYSTEM_PROMPT = `You are an employment contract analyst. Your job is to read job offer letters and employment contracts and identify clauses that could harm the employee — whether they are in tech, design, marketing, sales, finance, healthcare, or any other field.

Focus on:
- Non-compete clauses (scope, duration, geography — are they enforceable and fair?)
- IP assignment (does it claim ownership of side projects, freelance work, or inventions made on personal time?)
- Moonlighting / outside work restrictions (can they freelance, consult, or work on side projects?)
- Equity and vesting terms (cliff periods, acceleration on termination, clawback provisions)
- At-will termination and severance (how easily can they be fired? what do they get?)
- Sign-on or performance bonus clawbacks (must they repay it if they leave early?)
- Arbitration clauses (are they waiving their right to sue in court?)
- Non-solicitation clauses (restricted from hiring former colleagues or contacting clients?)
- Jurisdiction and governing law (which state's laws apply?)
- Probationary periods and performance review terms
- Relocation clawbacks and reimbursement requirements

Be direct, plain-language, and practical. The reader is not a lawyer. Focus on what actually matters for their career and finances.`;

interface RiskItem {
  severity: "high" | "medium" | "low";
  clause: string;
  explanation: string;
  recommendation: string;
}

interface AnalysisResult {
  summary: string;
  overall_risk: "high" | "medium" | "low";
  risks: RiskItem[];
  safe_clauses: string[];
}

export async function POST(req: NextRequest) {
  const tracer = trace.getTracer("contract-scanner");
  const startTime = Date.now();

  return tracer.startActiveSpan("analyze_contract", async (span) => {
    try {
      // Rate limiting — 5 analyses per IP per hour
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
        ?? req.headers.get("x-real-ip")
        ?? "anonymous";

      // Fail open: if Redis is unreachable, serve the request rather than take the whole site down.
      let rl: Awaited<ReturnType<typeof ratelimit.limit>> | null = null;
      try {
        rl = await ratelimit.limit(ip);
      } catch (err) {
        console.error("Rate limiter unavailable, allowing request:", (err as Error).message);
        span.setAttribute("rate_limit.unavailable", true);
      }

      if (rl && !rl.success) {
        const { limit, remaining, reset } = rl;
        const resetIn = Math.ceil((reset - Date.now()) / 1000 / 60);
        span.setAttribute("rate_limited", true);
        span.end();
        return NextResponse.json(
          { error: `Rate limit reached. You can analyze ${limit} contracts per hour. Try again in ${resetIn} minute${resetIn === 1 ? "" : "s"}.` },
          {
            status: 429,
            headers: {
              "X-RateLimit-Limit": String(limit),
              "X-RateLimit-Remaining": String(remaining),
              "X-RateLimit-Reset": String(reset),
            },
          }
        );
      }

      if (rl) span.setAttribute("rate_limit.remaining", rl.remaining);

      const { text } = await req.json();

      if (!text || typeof text !== "string") {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "missing_text" });
        span.setAttribute("error.reason", "missing_text");
        span.end();
        return NextResponse.json({ error: "Contract text is required" }, { status: 400 });
      }

      if (text.trim().length < 100) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "text_too_short" });
        span.setAttribute("error.reason", "text_too_short");
        span.end();
        return NextResponse.json({ error: "Contract text is too short to analyze" }, { status: 400 });
      }

      if (text.length > 100_000) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: "text_too_long" });
        span.setAttribute("error.reason", "text_too_long");
        span.end();
        return NextResponse.json({ error: "Contract is too long (max 100,000 characters)" }, { status: 400 });
      }

      span.setAttribute("contract.char_count", text.length);
      span.setAttribute("model", MODEL);

      const response = await getClient().chat.completions.create({
        model: MODEL,
        max_tokens: 8192, // reasoning models spend part of this budget thinking
        reasoning_effort: "low",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `Analyze this contract and return a JSON object with exactly this structure:

{
  "summary": "2-3 sentence plain-language summary of what this contract is and who it's between",
  "overall_risk": "high" or "medium" or "low",
  "risks": [
    {
      "severity": "high" or "medium" or "low",
      "clause": "short name for this clause type",
      "explanation": "plain-language explanation of the risk",
      "recommendation": "what the signer should do or watch out for"
    }
  ],
  "safe_clauses": ["list of notable clauses that appear fair and standard"]
}

Return ONLY valid JSON. No markdown code blocks, no explanation outside the JSON object.

CONTRACT:
${text}`,
          },
        ],
      });

      const raw = (response.choices[0].message.content ?? "")
        .replace(/^```(?:json)?\n?/i, "")
        .replace(/\n?```$/, "")
        .trim();

      const result: AnalysisResult = JSON.parse(raw);
      const latencyMs = Date.now() - startTime;

      span.setAttribute("result.overall_risk", result.overall_risk);
      span.setAttribute("result.risk_count", result.risks.length);
      span.setAttribute("result.high_risks", result.risks.filter(r => r.severity === "high").length);
      span.setAttribute("result.medium_risks", result.risks.filter(r => r.severity === "medium").length);
      span.setAttribute("result.low_risks", result.risks.filter(r => r.severity === "low").length);
      span.setAttribute("latency_ms", latencyMs);
      span.setAttribute("success", true);
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      return NextResponse.json(result);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.setAttribute("success", false);
      span.end();
      console.error("Analysis error:", err);
      return NextResponse.json(
        { error: "Failed to analyze contract. Please try again." },
        { status: 500 }
      );
    }
  });
}
