import { handle } from "./handler.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const need = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`${k} がありません`);
  return v;
};

Deno.serve((req) => handle(req, { url: need("SUPABASE_URL"), serviceKey: need("SUPABASE_SERVICE_ROLE_KEY"), anonKey: need("SUPABASE_ANON_KEY") }));
