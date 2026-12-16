import { NestorAdapter, type NestorAdapterOptions } from "./NestorAdapter.ts";
import type { BackendAdapter } from "../../core/BackendAdapter";

/** The only composition point that knows the concrete Nestor adapter. */
export function createNestorBackendAdapter(options: NestorAdapterOptions): BackendAdapter {
  return new NestorAdapter(options);
}
