import { handleFredData } from "./fred-data.mjs";

const DEFAULT_SERIES = [
  "GDPC1",
  "GDP",
  "GDPDEF",
  "A191RL1Q225SBEA",
  "GPDIC1",
  "GCEC1",
];

export function handleGdpData(request, _env = {}, dependencies = {}) {
  return handleFredData(
    request,
    {
      endpointName: "GDP",
      defaultSeries: DEFAULT_SERIES,
      scheduleAction: true,
    },
    dependencies,
  );
}
