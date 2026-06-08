import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";

axios.defaults.withCredentials = true;

// Collapse concurrent identical GETs (Strict Mode double-invoke, or two components
// fetching the same resource) onto one network call. Mutations are never coalesced;
// requests with their own AbortSignal are skipped so one caller's abort can't cancel
// another's request.
const inFlightGets = new Map<string, Promise<unknown>>();

const buildKey = (config: InternalAxiosRequestConfig): string =>
  `${config.baseURL ?? ""}|${config.url ?? ""}|${config.params ? JSON.stringify(config.params) : ""}`;

const defaultAdapter = axios.getAdapter(axios.defaults.adapter) as AxiosAdapter;

axios.defaults.adapter = (config) => {
  if ((config.method ?? "get").toLowerCase() !== "get" || config.signal) {
    return defaultAdapter(config);
  }

  const key = buildKey(config);
  const existing = inFlightGets.get(key);
  if (existing) return existing as ReturnType<AxiosAdapter>;

  const request = defaultAdapter(config).finally(() => inFlightGets.delete(key));
  inFlightGets.set(key, request);
  return request;
};

export default axios;
