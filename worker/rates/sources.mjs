export const RATE_SOURCES = Object.freeze([
  Object.freeze({
    id: "gb.bank-of-england",
    countryCode: "GB",
    countryName: "United Kingdom",
    currencyCode: "GBP",
    centralBank: "Bank of England",
    sourceName: "Official Bank Rate history",
    measureCode: "IUDBEDR",
    measureName: "Official Bank Rate",
    unit: "percent_per_annum",
    sourceUnit: "%",
    endpointUrl: "https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp",
    officialSourceUrl: "https://www.bankofengland.co.uk/boeapps/database/Bank-Rate.asp",
    termsUrl: "https://www.bankofengland.co.uk/legal",
    licenseName: "Open Government Licence v3.0",
    licenseUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    attributionText:
      "Source: Bank of England, Official Bank Rate history. Contains public sector information licensed under the Open Government Licence v3.0.",
    changeNotice:
      "Date and numeric formatting normalized; the published Bank Rate values are unchanged.",
    parserVersion: "boe-bank-rate-v2",
    timeZone: "Europe/London",
    staleAfterSeconds: 259200,
  }),
  Object.freeze({
    id: "ca.bank-of-canada",
    countryCode: "CA",
    countryName: "Canada",
    currencyCode: "CAD",
    centralBank: "Bank of Canada",
    sourceName: "Bank of Canada Valet API series V39079",
    measureCode: "V39079",
    measureName: "Target for the overnight rate (business daily)",
    unit: "percent_per_annum",
    sourceUnit: "Percent",
    endpointUrl: "https://www.bankofcanada.ca/valet/observations/V39079/json",
    officialSourceUrl: "https://www.bankofcanada.ca/valet/observations/V39079/json",
    termsUrl: "https://www.bankofcanada.ca/terms/",
    licenseName: "Bank of Canada Terms of Use",
    licenseUrl: "https://www.bankofcanada.ca/terms/",
    attributionText:
      "Source: Bank of Canada, Valet series V39079. Date and numeric formatting normalized; rate values unchanged. The source information is available free of charge from the Bank of Canada.",
    changeNotice:
      "Observation dates and numeric formatting normalized; the published rate values are unchanged.",
    parserVersion: "boc-v39079-v1",
    timeZone: "America/Toronto",
    staleAfterSeconds: 259200,
  }),
  Object.freeze({
    id: "ea.ecb",
    countryCode: "EA",
    countryName: "Euro area",
    currencyCode: "EUR",
    centralBank: "European Central Bank",
    sourceName: "ECB Data Portal SDMX series",
    measureCode: "FM.B.U2.EUR.4F.KR.DFR.LEV",
    measureName: "Deposit facility - date of changes (raw data) - Level",
    unit: "percent_per_annum",
    sourceUnit: "PCPA",
    endpointUrl:
      "https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?format=csvdata",
    officialSourceUrl:
      "https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?format=csvdata",
    termsUrl:
      "https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html",
    licenseName: "ECB website copyright terms",
    licenseUrl:
      "https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html",
    attributionText:
      "Source: European Central Bank (ECB). Date and numeric formatting normalized; the published rate values are unchanged. ECB data is available free of charge from the ECB Data Portal.",
    changeNotice:
      "SDMX records normalized to ISO dates and decimal values; rate values are unchanged.",
    parserVersion: "ecb-dfr-sdmx-v2",
    timeZone: "Europe/Brussels",
    staleAfterSeconds: 604800,
  }),
]);

export const RATE_SOURCE_BY_ID = new Map(
  RATE_SOURCES.map((source) => [source.id, source]),
);

export const RATE_SOURCE_IDS = new Set(RATE_SOURCE_BY_ID.keys());
