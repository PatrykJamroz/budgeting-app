"use client";

import { useAuthContext } from "@/contexts/AuthProvider";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, FormEvent, Suspense } from "react";
import { PAGE_BG } from "@/components/AppShell";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";

function LoginForm() {
    const { login, session } = useAuthContext();
    const router = useRouter();
    const { t } = useTranslation();
    const searchParams = useSearchParams();
    const redirect = searchParams.get('redirect') || '/dashboard';
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string>("");

    useEffect(() => {
        if (session) {
            router.push(redirect);
        }
    }, [session, router, redirect]);

    async function handleSubmit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        setIsLoading(true);
        setError("");

        const formData = new FormData(e.currentTarget);
        const username = formData.get("username") as string;
        const password = formData.get("password") as string;

        try {
            await login(username, password);
            router.push(redirect);
        } catch (err) {
            setError(t("general.login.invalid"));
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    }

    return (
        <div className={`flex min-h-screen items-center justify-center p-4 text-sm ${PAGE_BG}`}>
            <section className="w-full max-w-sm rounded-2xl border bg-white p-6">
                <div className="mb-5">
                    <h1 className="text-xl font-bold">{t("general.login.title")}</h1>
                    <p className="text-muted-foreground">{t("general.login.subtitle")}</p>
                </div>
                <div>
                    <form onSubmit={handleSubmit} className="space-y-4" suppressHydrationWarning>
                        <div className="space-y-2">
                            <Label htmlFor="username">{t("general.login.username")}</Label>
                            <Input
                                id="username"
                                name="username"
                                type="text"
                                autoComplete="username"
                                required
                                disabled={isLoading}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="password">{t("general.login.password")}</Label>
                            <Input
                                id="password"
                                name="password"
                                type="password"
                                autoComplete="current-password"
                                required
                                disabled={isLoading}
                            />
                        </div>
                        {error && (
                            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                                {error}
                            </div>
                        )}
                        <Button
                            type="submit"
                            className="w-full"
                            disabled={isLoading}
                        >
                            {isLoading ? t("general.login.submitting") : t("general.login.submit")}
                        </Button>
                    </form>
                </div>
            </section>
        </div>
    );
}

export default function LoginPage() {
    return (
        <Suspense fallback={
            <div className={`min-h-screen ${PAGE_BG}`} />
        }>
            <LoginForm />
        </Suspense>
    );
}