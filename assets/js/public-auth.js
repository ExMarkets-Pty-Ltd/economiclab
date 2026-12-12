(function () {
  "use strict";

  const SDK_URL = "https://esm.sh/@supabase/supabase-js@2.57.4";
  const CONFIG_PLACEHOLDER = "REPLACE_WITH_PUBLIC_SUPABASE_PUBLISHABLE_KEY";
  let clientPromise;

  function getClient() {
    const config = window.ECONOMICLAB_PUBLIC_AUTH_CONFIG;
    if (
      !config ||
      config.supabaseUrl !== "https://lueqgwbqvkjgxotdtlir.supabase.co" ||
      !config.publishableKey ||
      config.publishableKey === CONFIG_PLACEHOLDER
    ) {
      return Promise.reject(new Error("Public authentication is not configured."));
    }

    if (!clientPromise) {
      clientPromise = import(SDK_URL).then(({ createClient }) =>
        createClient(config.supabaseUrl, config.publishableKey, {
          auth: {
            autoRefreshToken: true,
            detectSessionInUrl: true,
            flowType: "pkce",
            persistSession: true,
            storageKey: "economiclab-public-auth",
          },
        }),
      );
    }

    return clientPromise;
  }

  function safeAuthMessage(error, fallback) {
    const message = String(error?.message || "").toLowerCase();
    if (message.includes("email not confirmed") || message.includes("invalid login credentials")) {
      return "Email or password is incorrect.";
    }
    return fallback;
  }

  window.EconomicLabPublicAuth = Object.freeze({
    getClient,
    isRegistrationEnabled: () => window.ECONOMICLAB_PUBLIC_AUTH_CONFIG?.registrationEnabled === true,
    safeAuthMessage,
  });
})();