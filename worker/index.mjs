import { routeStagingRequest } from "./routing.mjs";

export default {
  fetch(request, env) {
    return routeStagingRequest(request, env.ASSETS);
  },
};
