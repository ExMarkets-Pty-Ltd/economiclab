import { routeStagingRequest } from "./routing.mjs";
import { handleNetlifyFunction } from "./functions/index.mjs";
import { runCalendarIngestion } from "./calendar/ingestion.mjs";

export default {
  fetch(request, env) {
    const functionResponse = handleNetlifyFunction(request, env);
    if (functionResponse) return functionResponse;
    return routeStagingRequest(request, env.ASSETS);
  },
  scheduled(_controller, env, context) {
    context.waitUntil(
      runCalendarIngestion(env).catch((error) => {
        console.error("Calendar scheduled ingestion failed", {
          name: error instanceof Error ? error.name : "UnknownError",
        });
      }),
    );
  },
};
