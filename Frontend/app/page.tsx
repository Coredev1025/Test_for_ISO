"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import Image from "next/image";
import { useState, useEffect, useCallback } from "react";
import * as Sentry from "@sentry/nextjs";
import axios from "@/app/utils/axiosConfig";
import { verifySession } from "./utils/cookies";
import { useAppContext } from "@/app/context/index";
import Spinner from "@/components/ui/spin";
import { showSuccessToast, showErrorToast } from "@/lib/toast-utils";
import { logXeroOAuthResult } from "@/lib/xero-oauth-result";
import { RedirectProcessingOverlay } from "@/components/ui/redirect-processing-overlay";

const exchangedTickets = new Set<string>();

// Only the ISO+ (ISOPlus) login flow is reported to Sentry — not support-admin
// login, session checks, or anything else.
const ISOPLUS_LOGIN_METHODS = new Set(["isoplus_oauth_redirect", "oauth_ticket_exchange"]);

function captureAuthError(
  err: unknown,
  authMethod: string,
  extra?: Record<string, unknown>,
) {
  if (!ISOPLUS_LOGIN_METHODS.has(authMethod)) return;

  const name = (err as { name?: string })?.name;
  if (name === "CanceledError" || name === "AbortError") return;

  const response = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
  Sentry.captureException(err, {
    tags: { feature: "auth", auth_method: authMethod },
    extra: {
      status: response?.status,
      backendMessage: response?.data?.message,
      ...extra,
    },
  });
}

export default function LoginPage() {
  const router = useRouter();
  const { setUser, setWorkspaces } = useAppContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSupportLogin, setIsSupportLogin] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isFinishingSignIn, setIsFinishingSignIn] = useState(false);
  
  useEffect(() => {
    let cancelled = false;

    const cleanUrl = () =>
      window.history.replaceState({}, "", window.location.pathname);

    const redeemTicket = async (ticket: string) => {
      if (exchangedTickets.has(ticket)) return;
      exchangedTickets.add(ticket);
      setIsLoading(true);
      try {
        const response = await axios.post(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/auth/oauth-exchange`,
          { ticket },
          { withCredentials: true }
        );
        if (response.status === 200) {
          setUser(response.data.user);
          showSuccessToast("Login successful");
          cleanUrl();
          router.push("/dashboard");
          return;
        }
      } catch (err: any) {
        if (err.name !== "CanceledError" && err.name !== "AbortError") {
          console.error("OAuth ticket exchange failed:", err);
          captureAuthError(err, "oauth_ticket_exchange");
          showErrorToast("OAuth login failed", {
            description:
              err.response?.data?.message || "An error occurred during OAuth login",
          });
        }
        cleanUrl();
        setIsLoading(false);
        setIsFinishingSignIn(false);
      }
    };

    const params = new URLSearchParams(window.location.search);
    const ticket = params.get("ticket");
    const loginError = params.get("login");

    const xero = params.get("xero");
    if (logXeroOAuthResult("connection", "xero", xero)) {
      if (xero === "success") {
        showSuccessToast("Connected to Xero", {
          description: "Your Xero account was connected successfully.",
        });
      } else {
        showErrorToast("Xero connection failed", {
          description: "We couldn't complete the Xero connection. Please try again.",
        });
      }
      cleanUrl();
    }

    const xeroSignup = params.get("xero_signup");
    if (logXeroOAuthResult("signup", "xero_signup", xeroSignup)) {
      if (xeroSignup === "success") {
        showSuccessToast("Sign-up request received! We'll be in touch.");
      } else if (xeroSignup === "duplicate") {
        showSuccessToast("You have already signed up. We'll be in touch shortly.");
      } else {
        showErrorToast("Sign-up failed", {
          description: "We couldn't complete your Xero sign-up. Please try again.",
        });
      }
      cleanUrl();
    }

    if (ticket) {
      setIsFinishingSignIn(true);
      redeemTicket(ticket);
      return () => {
        cancelled = true;
      };
    }

    if (loginError === "error") {
      showErrorToast("OAuth login failed", {
        description: "Authentication failed. Please try again.",
      });
      cleanUrl();
    }

    const checkToken = async () => {
      try {
        setIsLoading(true);
        const valid = await verifySession();
        if (cancelled) return;

        if (
          valid &&
          typeof valid === "object" &&
          "status" in valid &&
          valid.status === 200 &&
          valid.data?.user
        ) {
          setUser(valid.data.user);
          router.push("/dashboard");
        } else {
          await axios.post(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/auth/logout`, {});
          if (cancelled) return;
          localStorage.removeItem("user");
          localStorage.removeItem("workspace");
          localStorage.removeItem("board");
          setUser({
            id: "",
            name: "",
            email: "",
            avatar: "",
            role: "isoplus_user"
          });
          setWorkspaces([]);
        }
      } catch (err: any) {
        if (err.name !== "CanceledError" && err.name !== "AbortError") {
          console.error("Token verification failed:", err);
          captureAuthError(err, "session_verify");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    checkToken();

    return () => {
      cancelled = true;
    };
  }, [router, setUser, setWorkspaces]);

  const handleAdminLogin = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);
    try {
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/auth/login`,
        { email, password }
      );

      if (response.status === 200) {
        setUser(response.data.user);
        showSuccessToast("Login successful");
        router.push('/dashboard');
      } else {
        setError("Credential is not correct!");
        showErrorToast("Login failed", { description: "Invalid credentials" });
      }
    } catch (err: any) {
      if (err.name !== "CanceledError" && err.name !== "AbortError") {
        console.error("Token verification failed:", err);
        captureAuthError(err, "support_agent_password");
        showErrorToast("Login failed", { description: err.response?.data?.message || "An error occurred during login" });
      }
    } finally {
      setIsLoading(false);
    }
  }, [email, password, router, setUser]);

  const handleISOPlusLogin = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const redirectUrl = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/auth/isoplus/redirect`,
        {
          headers: { 'X-API-Version': '2025-02-26.morava' },
        }
      );

      if (redirectUrl.status === 200 && redirectUrl.data?.redirect_uri) {
        window.location.href = redirectUrl.data.redirect_uri;
        return;
      }
      setIsLoading(false);
    } catch (err: any) {
      if (err.name !== "CanceledError" && err.name !== "AbortError") {
        console.error("Failed to initiate OAuth login:", err);
        captureAuthError(err, "isoplus_oauth_redirect");
        showErrorToast("OAuth redirect failed", { description: err.response?.data?.message || "Failed to initiate OAuth login" });
      }
      setIsLoading(false);
    }
  }, []);

  return (
    <div className="relative min-h-screen bg-background flex items-center justify-center p-4 sm:p-8 overflow-hidden">
      {isFinishingSignIn && (
        <RedirectProcessingOverlay message="Finishing sign-in…" />
      )}
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_50%_at_50%_-20%,hsl(var(--primary)/0.12),transparent)]"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute -right-24 top-1/4 h-72 w-72 rounded-full bg-secondary/15 blur-3xl"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute -left-24 bottom-1/4 h-64 w-64 rounded-full bg-primary/10 blur-3xl"
        aria-hidden
      />
      <Card className="relative w-full max-w-md border border-border/80 bg-card/90 p-8 shadow-xl backdrop-blur-sm sm:p-10">
        {isSupportLogin ? (
          // Support Agent Login
          <div className="space-y-6">
            <div className="space-y-1 text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                Support agent sign-in
              </h1>
              <p className="text-sm text-muted-foreground">
                Use your ISO+™ Portal administrator credentials
              </p>
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
              >
                {error}
              </div>
            )}
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="Enter your email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={isLoading}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={isLoading}
                />
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                Login as Support Agent
                {isLoading && <span className="ml-2"><Spinner /></span>}
              </Button>
            </form>
            <Button
              variant="ghost"
              className="w-full text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setIsSupportLogin(false)}
              disabled={isLoading}
            >
              Back to ISO+™ sign-in
            </Button>
          </div>
        ) : (
          // ISO+ Login
          <div className="space-y-6">
            <div className="text-center space-y-4">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                ISO+™ Portal
              </h1>
              <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                Sign in with your ISO+™ account or register via Xero
              </p>
              <div className="flex items-center justify-center pt-2">
                <Image
                  src="/assets/logo_rgb_black.png"
                  alt="ISO+™ Logo"
                  width={140}
                  height={140}
                  className="mx-auto dark:hidden"
                  priority
                />
                <Image
                  src="/assets/logo_rgb_white.png"
                  alt="ISO+™ Logo"
                  width={140}
                  height={140}
                  className="mx-auto hidden dark:block"
                  priority
                />
              </div>
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
              >
                {error}
              </div>
            )}
            <Button
              onClick={handleISOPlusLogin}
              className="w-full gap-2 font-semibold shadow-md shadow-primary/10"
              size="lg"
              disabled={isLoading}
            >
              Sign in with ISO+™
              {isLoading && <Spinner />}
            </Button>
            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border/80" />
              </div>
              <div className="relative flex justify-center text-xs uppercase tracking-wide">
                <span className="bg-card px-3 text-muted-foreground">or</span>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full border-border/80 bg-background/50 py-6 font-medium backdrop-blur-sm hover:bg-muted/60"
              size="lg"
              disabled={isLoading}
              onClick={() => router.push("/signup/xero")}
            >
              Sign up with Xero
            </Button>
            <div className="text-center text-sm text-muted-foreground leading-relaxed">
              By continuing, you agree to our{" "}
              <Link
                href="https://www.isoconsultingservices.com.au/iso-terms-of-service/"
                className="text-primary hover:underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Terms of Service
              </Link>
              {" "}and{" "}
              <Link
                href="https://www.isoconsultingservices.com.au/iso-privacy-policy/"
                className="text-primary hover:underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Privacy Policy
              </Link>
            </div>
            <Button
              variant="ghost"
              className="w-full text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setIsSupportLogin(true)}
              disabled={isLoading}
            >
              Support agent sign-in
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}