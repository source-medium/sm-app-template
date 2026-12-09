import vinext from "vinext/server/fetch-handler";
import { withByteRanges } from "./src/lib/byte-ranges";

export default {
  async fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> {
    return withByteRanges(request, await vinext.fetch(request, env, ctx));
  },
};
