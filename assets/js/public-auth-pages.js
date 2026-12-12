(function () {
  "use strict";

  const authApi = window.EconomicLabPublicAuth;
  const pageOrigin = window.location.origin;
  const callbackUrl = new URL("/auth/callback/", pageOrigin).href;
  const recoveryCallbackUrl = new URL("/auth/callback/?flow=recovery", pageOrigin).href;
  const termsVersion = "public-terms-v1";

  function setMessage(message, kind) {
    const target = document.querySelector("[data-message]");
    if (!target) return;
    target.textContent = message || "";
    target.dataset.kind = kind || "info";
    target.setAttribute("role", kind === "error" ? "alert" : "status");
  }

  function setBusy(form, busy, label) {
    const button = form.querySelector('button[type="submit"]');
    if (!button) return;
    if (busy) {
      button.dataset.idleLabel = button.textContent.trim();
      button.textContent = label;
    } else if (button.dataset.idleLabel) {
      button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
    button.disabled = busy;
  }

  function validPassword(password) {
    return password.length >= 12 && /[a-z]/i.test(password) && /\d/.test(password);
  }

  function initializePasswordToggles() {
    document.querySelectorAll("[data-toggle-password]").forEach((button) => {
      button.addEventListener("click", () => {
        const input = document.getElementById(button.dataset.togglePassword);
        if (!input) return;
        const reveal = input.type === "password";
        input.type = reveal ? "text" : "password";
        button.textContent = reveal ? "Hide" : "Show";
        button.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
      });
    });
  }

  async function handleRegister(form) {
    if (!authApi.isRegistrationEnabled()) {
      setMessage("Public registration is temporarily unavailable. New account creation is not currently open.", "error");
      form.setAttribute("aria-disabled", "true");
      const fields = form.querySelector("[data-registration-fields]");
      if (fields) fields.disabled = true;
      return;
    }
    form.removeAttribute("aria-disabled");
    const fields = form.querySelector("[data-registration-fields]");
    if (fields) fields.disabled = false;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMessage("", "info");
      if (!form.reportValidity()) return;

      const values = new FormData(form);
      const fullName = String(values.get("fullName") || "").trim();
      const username = String(values.get("username") || "").trim().toLowerCase();
      const email = String(values.get("email") || "").trim();
      const password = String(values.get("password") || "");
      const confirmPassword = String(values.get("confirmPassword") || "");
      const acceptedTerms = values.get("termsAccepted") === "on";

      if (!/^[a-z0-9_]{3,32}$/.test(username)) {
        setMessage("Choose a username with 3-32 letters, numbers, or underscores.", "error");
        return;
      }
      if (!validPassword(password)) {
        setMessage("Use at least 12 characters with both letters and numbers.", "error");
        return;
      }
      if (password !== confirmPassword) {
        setMessage("The passwords do not match.", "error");
        return;
      }
      if (!acceptedTerms) {
        setMessage("Accept the Terms of Use to create an account.", "error");
        return;
      }

      setBusy(form, true, "Creating account…");
      try {
        const client = await authApi.getClient();
        const { error } = await client.auth.signUp({
          email,
          password,
          options: {
            data: {
              economiclab_registration: true,
              full_name: fullName,
              username,
              terms_accepted: true,
              terms_version: termsVersion,
            },
            emailRedirectTo: callbackUrl,
          },
        });
        if (error) throw error;
        form.reset();
        setMessage("If registration can be completed, a verification link will be sent to that address. Check your inbox and spam folder.", "success");
      } catch (error) {
        console.error("Public registration request failed.");
        const duplicateUsername = error?.code === "23505" || String(error?.message || "").includes("member_profiles_username_lower_unique");
        setMessage(
          duplicateUsername
            ? "That username is unavailable. Choose another username and try again."
            : "We could not complete registration. Check your details and try again.",
          "error",
        );
      } finally {
        setBusy(form, false);
      }
    });
  }

  async function handleLogin(form) {
    const resendButton = document.querySelector("[data-resend-verification]");
    let pendingEmail = "";
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMessage("", "info");
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      const email = String(values.get("email") || "").trim();
      pendingEmail = email;
      const password = String(values.get("password") || "");
      setBusy(form, true, "Signing in…");
      try {
        const client = await authApi.getClient();
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (!data.user?.email_confirmed_at) {
          await client.auth.signOut({ scope: "local" });
          resendButton.hidden = false;
          setMessage("Sign-in could not be completed. Check your credentials and verify your email address.", "error");
          return;
        }
        window.location.replace("/account/");
      } catch (error) {
        if (error?.code === "email_not_confirmed" || String(error?.message || "").toLowerCase().includes("email not confirmed")) {
          resendButton.hidden = false;
        }
        setMessage(authApi.safeAuthMessage(error, "Sign-in could not be completed. Check your credentials and verify your email address."), "error");
      } finally {
        setBusy(form, false);
      }
    });

    resendButton.addEventListener("click", async () => {
      resendButton.disabled = true;
      try {
        const client = await authApi.getClient();
        await client.auth.resend({ type: "signup", email: pendingEmail });
      } catch (error) {
        console.error("Public verification resend request failed.");
      } finally {
        setMessage("If a verification message can be sent, it will arrive shortly.", "success");
        resendButton.disabled = false;
      }
    });
  }

  async function handleForgotPassword(form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMessage("", "info");
      if (!form.reportValidity()) return;
      const email = String(new FormData(form).get("email") || "").trim();
      setBusy(form, true, "Sending…");
      try {
        const client = await authApi.getClient();
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: recoveryCallbackUrl });
        if (error) throw error;
      } catch (error) {
        console.error("Public password recovery request failed.");
      } finally {
        form.reset();
        setBusy(form, false);
        setMessage("If an account can receive a recovery link at that address, an email will arrive shortly.", "success");
      }
    });
  }

  function displayRecoveryForm() {
    const form = document.querySelector("[data-new-password-form]");
    const description = document.querySelector("[data-callback-description]");
    const title = document.querySelector("#callback-title");
    if (!form) return;
    form.hidden = false;
    if (title) title.textContent = "Choose a new password";
    if (description) description.textContent = "Your recovery link is valid. Choose a new password for this public website account.";
  }

  async function handleCallback() {
    const description = document.querySelector("[data-callback-description]");
    if (!description || !authApi) return;

    let recoveryMode = new URLSearchParams(window.location.search).get("flow") === "recovery" ||
      new URLSearchParams(window.location.search).get("type") === "recovery";
    let recoverySession = null;
    let resolveRecovery;
    let recoveryTimer;
    const recoveryEvent = new Promise((resolve) => { resolveRecovery = resolve; });
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    recoveryMode ||= hashParams.get("type") === "recovery";
    if (hashParams.has("error") || new URLSearchParams(window.location.search).has("error")) {
      window.history.replaceState(null, "", "/auth/callback/");
      description.textContent = "This link has expired or is invalid. Request a fresh link and try again.";
      setMessage("No credentials or link details are shown here. You can request another email below.", "error");
      return;
    }

    let authSubscription;
    try {
      const client = await authApi.getClient();
      const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY" && session) {
          recoveryMode = true;
          recoverySession = session;
          resolveRecovery(session);
          displayRecoveryForm();
        }
      });
      authSubscription = subscription;
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      window.history.replaceState(null, "", "/auth/callback/");

      let callbackSession = data.session;
      if (recoveryMode && !callbackSession) {
        callbackSession = recoverySession || await Promise.race([
          recoveryEvent,
          new Promise((resolve) => { recoveryTimer = window.setTimeout(() => resolve(null), 10000); }),
        ]);
        window.clearTimeout(recoveryTimer);
      }

      if (recoveryMode && callbackSession) {
        displayRecoveryForm();
        return;
      }
      if (callbackSession?.user?.email_confirmed_at) {
        description.textContent = "Email verified. Your public EconomicLab account is ready.";
        window.setTimeout(() => window.location.replace("/account/"), 1200);
      } else {
        description.textContent = "This link has expired or could not be verified. Request a fresh email and try again.";
        setMessage("If you were verifying your email, you can now return to sign in or request another link.", "error");
      }

    } catch (error) {
      window.history.replaceState(null, "", "/auth/callback/");
      description.textContent = "This link could not be verified. Request a fresh email and try again.";
      setMessage("The one-time link may have expired or already been used.", "error");
    } finally {
      window.clearTimeout(recoveryTimer);
      authSubscription?.unsubscribe();
    }
  }

  async function handleNewPassword(form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setMessage("", "info");
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      const password = String(values.get("password") || "");
      const confirmation = String(values.get("confirmPassword") || "");
      if (!validPassword(password)) {
        setMessage("Use at least 12 characters with both letters and numbers.", "error");
        return;
      }
      if (password !== confirmation) {
        setMessage("The passwords do not match.", "error");
        return;
      }
      setBusy(form, true, "Updating…");
      try {
        const client = await authApi.getClient();
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        setMessage("Your password has been updated. Redirecting to your account…", "success");
        window.setTimeout(() => window.location.replace("/account/"), 1200);
      } catch (error) {
        setMessage("The password could not be updated. Request a new recovery link and try again.", "error");
      } finally {
        setBusy(form, false);
      }
    });
  }

  async function handleAccountPage() {
    const summary = document.querySelector("[data-account-summary]");
    const profileForm = document.querySelector("[data-profile-form]");
    const passwordForm = document.querySelector("[data-change-password-form]");
    const logoutButton = document.querySelector("[data-logout]");
    if (!summary || !profileForm || !authApi) return;

    try {
      const client = await authApi.getClient();
      const { data: { user }, error: userError } = await client.auth.getUser();
      if (userError || !user || !user.email_confirmed_at) {
        window.location.replace("/login/");
        return;
      }
      const { data: profile, error: profileError } = await client
        .from("member_profiles")
        .select("id, username, full_name, avatar_url, terms_accepted_at, onboarding_completed")
        .eq("id", user.id)
        .single();
      if (profileError) throw profileError;

      document.querySelector("[data-account-email]").textContent = user.email || "";
      document.querySelector("[data-account-verification]").textContent = user.email_confirmed_at ? "Verified" : "Not verified";
      profileForm.elements.fullName.value = profile.full_name || "";
      profileForm.elements.username.value = profile.username || "";
      profileForm.elements.avatarUrl.value = profile.avatar_url || "";
      const termsRow = profileForm.querySelector("[data-profile-terms]");
      const termsInput = termsRow?.querySelector('input[name="termsAccepted"]');
      if (termsRow) termsRow.hidden = Boolean(profile.onboarding_completed);
      summary.hidden = false;
      profileForm.hidden = false;
      passwordForm.hidden = !profile.onboarding_completed;
      logoutButton.hidden = false;

      profileForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        setMessage("", "info");
        if (!profileForm.reportValidity()) return;
        const fullName = profileForm.elements.fullName.value.trim();
        const username = profileForm.elements.username.value.trim().toLowerCase();
        const avatarUrl = profileForm.elements.avatarUrl.value.trim();
        if (!/^[a-z0-9_]{3,32}$/.test(username)) {
          setMessage("Choose a username with 3-32 letters, numbers, or underscores.", "error");
          return;
        }
        if (avatarUrl && !/^https:\/\//.test(avatarUrl)) {
          setMessage("Avatar URL must use HTTPS.", "error");
          return;
        }
        if (!profile.onboarding_completed && !termsInput?.checked) {
          setMessage("Accept the public Terms of Use before completing onboarding.", "error");
          return;
        }
        setBusy(profileForm, true, "Saving…");
        try {
          const completion = !profile.onboarding_completed;
          if (completion) {
            const { error: rpcError } = await client.rpc("complete_member_profile", {
              p_full_name: fullName,
              p_username: username,
              p_avatar_url: avatarUrl || null,
              p_terms_accepted: true,
              p_terms_version: "public-terms-v1",
            });
            if (rpcError) throw rpcError;
            profile.onboarding_completed = true;
            if (termsRow) termsRow.hidden = true;
            setMessage("Onboarding completed and your profile has been saved.", "success");
          } else {
            const { error: rpcError } = await client.rpc("update_member_profile", {
              p_full_name: fullName,
              p_username: username,
              p_avatar_url: avatarUrl || null,
            });
            if (rpcError) throw rpcError;
            setMessage("Your profile has been saved.", "success");
          }
        } catch (error) {
          setMessage("Profile could not be saved. Check the username and try again.", "error");
        } finally {
          setBusy(profileForm, false);
        }
      });

      passwordForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        setMessage("", "info");
        if (!passwordForm.reportValidity()) return;
        const password = passwordForm.elements.password.value;
        const confirmation = passwordForm.elements.confirmPassword.value;
        if (!validPassword(password)) {
          setMessage("Use at least 12 characters with both letters and numbers.", "error");
          return;
        }
        if (password !== confirmation) {
          setMessage("The passwords do not match.", "error");
          return;
        }
        setBusy(passwordForm, true, "Updating…");
        try {
          const { error } = await client.auth.updateUser({ password });
          if (error) throw error;
          passwordForm.reset();
          setMessage("Your password has been updated.", "success");
        } catch (error) {
          setMessage("Password could not be updated. Sign in again and retry.", "error");
        } finally {
          setBusy(passwordForm, false);
        }
      });

      logoutButton.addEventListener("click", async () => {
        logoutButton.disabled = true;
        try {
          const { error } = await client.auth.signOut();
          if (error) throw error;
          window.location.replace("/login/");
        } catch (error) {
          logoutButton.disabled = false;
          setMessage("Sign-out could not be completed. Please retry.", "error");
        }
      });
    } catch (error) {
      console.error("Public account data could not be loaded.");
      setMessage("Account details could not be loaded. The public profile service may be unavailable or awaiting setup. Please try again later.", "error");
    }
  }

  function initialize() {
    if (!authApi) return;
    initializePasswordToggles();
    if (document.querySelector("[data-login-form], [data-register-form], [data-forgot-form]")) {
      authApi.getClient().then((client) => client.auth.getSession()).then(({ data, error }) => {
        if (error) return;
        if (data.session?.user?.email_confirmed_at) window.location.replace("/account/");
      }).catch(() => {});
    }
    const registerForm = document.querySelector("[data-register-form]");
    const loginForm = document.querySelector("[data-login-form]");
    const forgotForm = document.querySelector("[data-forgot-form]");
    const callbackForm = document.querySelector("[data-new-password-form]");
    if (registerForm) handleRegister(registerForm);
    if (loginForm) handleLogin(loginForm);
    if (forgotForm) handleForgotPassword(forgotForm);
    if (document.querySelector("[data-callback-description]")) handleCallback();
    if (callbackForm) handleNewPassword(callbackForm);
    if (document.querySelector("[data-account-summary]")) handleAccountPage();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();