import { handleFredData } from "./fred-data.mjs";

const DEFAULT_SERIES = [
  "PCEPI",
  "PCEPILFE",
  "PCE",
  "DSPI",
  "DPCERL1Q225SBEA",
  "A191RL1Q225SBEA",
];

export function handlePceData(request, _env = {}, dependencies = {}) {
  return handleFredData(
    request,
    {
      endpointName: "PCE",
      defaultSeries: DEFAULT_SERIES,
    },
    dependencies,
  );
}
