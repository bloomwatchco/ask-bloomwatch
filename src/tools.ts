import { ApiError, type ApiGet, type Params } from "./api";
import type { ToolCall } from "./core/loop";

// The lookups the model can ask for. Each one is a BloomWatch API request, and
// only the fields an answer needs are sent back, since every row is paid for.

export const DEFAULT_ROWS = 10;
export const MAX_ROWS = 25;

interface Field {
  type: "string" | "integer" | "boolean";
  description?: string;
  minimum?: number;
  maximum?: number;
  enum?: string[];
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, Field>; required: string[]; additionalProperties: false };
}

const text = (description: string): Field => ({ type: "string", description });
const days: Field = { type: "integer", minimum: 1, maximum: 365 };
const limit: Field = { type: "integer", minimum: 1, maximum: MAX_ROWS, description: `Rows to return, default ${DEFAULT_ROWS}. Use 1 when only the total is needed.` };
const offset: Field = { type: "integer", minimum: 0, maximum: 10_000, description: "Rows to skip, for the next page." };
const round = text("Pre-Seed, Seed, Series A, Series B, and so on.");

function def(name: string, description: string, properties: Record<string, Field>, required: string[] = []): ToolDef {
  return { name, description, parameters: { type: "object", properties, required, additionalProperties: false } };
}

export const TOOLS: ToolDef[] = [
  def("search_companies", "Find funded startups by round, headquarters, raise date, or whether they have open jobs. Newest raise first, with the total matching.", {
    round,
    place: text("Headquarters city, state, or country."),
    fundedWithinDays: { ...days, description: "Only raises in the last N days." },
    hasJobs: { type: "boolean", description: "true: only companies with open jobs. false: only companies with no open jobs." },
    limit,
    offset,
  }),
  def("search_jobs", "Find open jobs by company round, job location, remote, department, seniority, or employment type. Newest first, with the total matching.", {
    round,
    place: text("Job city, state, or country."),
    remote: { type: "boolean" },
    postedWithinDays: days,
    department: text("Text in the department or team name, e.g. engineering."),
    seniority: { type: "string", enum: ["Intern", "Junior", "Mid", "Senior", "Lead", "Staff", "Principal", "Director"] },
    employmentType: { type: "string", enum: ["full_time", "part_time", "contract", "temporary", "internship"] },
    limit,
    offset,
  }),
  def("get_company", "One company's funding, investors, summary, and newest open jobs.", { id: text("The ID at the end of a company link.") }, ["id"]),
];

export function checkInput(tool: ToolDef, input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "inputs must be an object";
  const { properties, required } = tool.parameters;
  const given = input as Record<string, unknown>;
  for (const name of required) if (given[name] === undefined) return `${name} is required`;
  for (const [name, v] of Object.entries(given)) {
    const f = Object.hasOwn(properties, name) ? properties[name] : undefined;
    if (!f) return `there is no input named ${name}`;
    if (f.type === "integer") {
      if (!Number.isInteger(v)) return `${name} must be a whole number`;
      if ((f.minimum !== undefined && (v as number) < f.minimum) || (f.maximum !== undefined && (v as number) > f.maximum)) return `${name} must be from ${f.minimum} to ${f.maximum}`;
    } else if (typeof v !== f.type) return `${name} must be a ${f.type}`;
    if (typeof v === "string" && (v.trim() === "" || v.length > 100)) return `${name} must be 1 to 100 characters`;
    if (f.enum && !f.enum.includes(v as string)) return `${name} must be one of ${f.enum.join(", ")}`;
  }
  return null;
}

interface Funding {
  id: string;
  name: string;
  fundingRound: string | null;
  fundingRoundEstimate: string | null;
  roundAmount: number | null;
  roundCurrency: string;
  roundCloseDate: string | null;
  locationHq: string | null;
}
interface Company extends Funding {
  website: string | null;
  investorNames: string[];
  industries: string[];
  oneLineSummary: string | null;
  employeeCountEstimate: string | null;
  openJobCount: number;
}
interface Job {
  title: string;
  location: string | null;
  remoteScope: string | null;
  isRemote: boolean | null;
  salary: { min: number; max: number; currency: string; period: string } | null;
  postedAt: string | null;
  firstSeenAt: string;
  company: Funding;
}
interface Page<T> {
  data: T[];
  total: number;
}

const day = (iso: string | null) => iso?.slice(0, 10);
const roundOf = (c: Funding) => c.fundingRound ?? (c.fundingRoundEstimate ? `${c.fundingRoundEstimate} (estimate)` : undefined);

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(amount);
}

/** The total and the next offset in words, so a short page is never read as the whole list. */
function paging(skip: number, returned: number, total: number) {
  const next = skip + returned;
  return {
    total,
    ...(returned > 0 ? { showing: `${skip + 1} to ${next} of ${total}` } : {}),
    ...(returned > 0 && next < total ? { more: `${total - next} more: same search with offset ${next}` } : {}),
  };
}

export interface ToolContext {
  get: ApiGet;
  /** Company links point here. */
  siteUrl: string;
}

/** Runs one tool call. Returns the text sent back to the model; throws only when a lookup itself fails. */
export async function runTool(call: ToolCall, ctx: ToolContext): Promise<string> {
  const tool = TOOLS.find((t) => t.name === call.name);
  if (!tool) return `Error: there is no tool named ${call.name}.`;
  const wrong = checkInput(tool, call.input);
  if (wrong) return `Error: wrong inputs, ${wrong}.`;
  const input = call.input as Record<string, string | number | boolean | undefined>;

  const link = (c: Funding) => `[${c.name.replace(/[[\]]/g, "")}](${ctx.siteUrl}/companies/${encodeURIComponent(c.id)})`;
  const company = (c: Company) => ({
    company: link(c),
    round: roundOf(c),
    raised: c.roundAmount == null ? undefined : money(c.roundAmount, c.roundCurrency),
    date: day(c.roundCloseDate),
    place: c.locationHq ?? undefined,
    industries: c.industries.join(", ") || undefined,
    openJobs: c.openJobCount,
  });
  const job = (j: Job, withCompany: boolean) => ({
    title: j.title,
    ...(withCompany ? { company: link(j.company), round: roundOf(j.company) } : {}),
    place: j.location ?? j.remoteScope ?? undefined,
    remote: j.isRemote || undefined,
    pay: j.salary ? `${money(j.salary.min, j.salary.currency)} to ${money(j.salary.max, j.salary.currency)} per ${j.salary.period}` : undefined,
    posted: day(j.postedAt ?? j.firstSeenAt),
  });
  const { place, limit: wanted, offset: skipInput, ...rest } = input;
  const skip = Number(skipInput ?? 0);
  const params: Params = { ...rest, location: place, limit: Math.min(Number(wanted ?? DEFAULT_ROWS), MAX_ROWS), offset: skip };

  try {
    if (tool.name === "get_company") {
      const id = encodeURIComponent(String(input.id));
      // "." and ".." would change the request path.
      if (/^\.+$/.test(id)) return "Error: no company with this ID. Find it with search_companies first.";
      const { data } = (await ctx.get(`/companies/${id}`)) as { data: Company };
      const jobs = (await ctx.get("/jobs", { companyId: String(input.id), limit: DEFAULT_ROWS })) as Page<Job>;
      return JSON.stringify({
        ...company(data),
        website: data.website ?? undefined,
        summary: data.oneLineSummary ?? undefined,
        investors: data.investorNames.join(", ") || undefined,
        employees: data.employeeCountEstimate ?? undefined,
        jobs: { ...paging(0, jobs.data.length, jobs.total), list: jobs.data.map((j) => job(j, false)) },
      });
    }
    if (tool.name === "search_companies") {
      const page = (await ctx.get("/companies", params)) as Page<Company>;
      return JSON.stringify({ ...paging(skip, page.data.length, page.total), companies: page.data.map(company) });
    }
    const page = (await ctx.get("/jobs", params)) as Page<Job>;
    return JSON.stringify({ ...paging(skip, page.data.length, page.total), jobs: page.data.map((j) => job(j, true)) });
  } catch (err) {
    if (tool.name === "get_company" && err instanceof ApiError && err.status === 404) return "Error: no company with this ID. Find it with search_companies first.";
    // Limits and bad inputs are worth telling the model, so it can say what happened.
    if (err instanceof ApiError && (err.status === 400 || err.status === 429)) return `Error: ${err.message}`;
    throw err;
  }
}
