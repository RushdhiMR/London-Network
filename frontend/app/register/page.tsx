"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { triggerGoogleOAuth } from "@/lib/googleAuth";
import { useAuth, dispatchTabLogin } from "@/lib/auth-context";
import { saveUserProfile } from "@/lib/userProfiles";
import { UserPlus } from "lucide-react";

export default function RegisterPage() {
  const router = useRouter();
  const auth = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [fullName, setFullName] = useState("");
  const [professionalTitle, setProfessionalTitle] = useState("");
  const [writerType, setWriterType] = useState<"Staff" | "Contributor">("Staff");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [yearsOfExperience, setYearsOfExperience] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [coverageAreasInput, setCoverageAreasInput] = useState("");
  const [expertiseSlots, setExpertiseSlots] = useState<string[]>(["", "", "", "", "", ""]);
  const [quote, setQuote] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [googleError, setGoogleError] = useState("");

  const getRedirectDestination = (userRole?: string) => {
    let dest: string | null = null;
    if (typeof window !== "undefined") {
      try {
        const params = new URLSearchParams(window.location.search);
        dest = params.get("redirect") || params.get("callbackUrl") || params.get("from") || params.get("next");
        if (!dest && document.referrer) {
          const refUrl = new URL(document.referrer);
          if (refUrl.origin === window.location.origin) {
            const path = refUrl.pathname;
            if (path && path !== "/login" && path !== "/register" && path !== "/forgot-password") {
              dest = path;
            }
          }
        }
      } catch (e) { }
    }
    const role = (userRole || "").toLowerCase();
    const isAdmin = role === "admin" || role === "co-admin";
    const isWriter = role === "writer" || role === "editor" || isAdmin;

    if (dest && dest.startsWith("/") && !dest.startsWith("//") && dest !== "/login" && dest !== "/register") {
      if (dest.startsWith("/admin") && !isAdmin) return isWriter ? "/writer" : "/reader";
      if (dest.startsWith("/writer") && !isWriter) return "/reader";
      return dest;
    }
    if (isAdmin) return "/admin";
    if (isWriter) return "/writer";
    return "/reader";
  };

  useEffect(() => {
    if (!auth.loading && auth.authenticated && auth.user) {
      router.replace(getRedirectDestination(auth.user.role));
    }
  }, [auth.loading, auth.authenticated, auth.user, router]);

  const handleGoogleSuccess = async (result: { credential?: string; accessToken?: string }) => {
    setIsGoogleLoading(true);
    setErrorMessage("");
    setGoogleError("");
    setSuccessMessage("");

    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credential: result.credential,
          accessToken: result.accessToken,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setGoogleError(data.error || "Google registration failed. Please try again.");
        setIsGoogleLoading(false);
        return;
      }

      const userObj = data.user;
      dispatchTabLogin({
        id: userObj.id,
        name: userObj.name,
        email: userObj.email,
        role: userObj.role,
        provider: userObj.provider || "google",
        avatar: userObj.avatar,
      }, data.token);

      localStorage.setItem("dj_toast", `Welcome to London BigBen, ${userObj.name}! Your account is ready.`);

      const targetDest = getRedirectDestination(userObj.role);
      setSuccessMessage(`✓ Authenticated as ${userObj.name} (${userObj.email}) with Google! Opening ${targetDest}...`);
      setTimeout(() => {
        window.location.href = targetDest;
      }, 500);
    } catch (err: any) {
      setGoogleError("Google registration failed. Please try again.");
      setIsGoogleLoading(false);
    }
  };

  const handleGoogleSignIn = () => {
    setErrorMessage("");
    setGoogleError("");
    setIsGoogleLoading(true);
    triggerGoogleOAuth(
      (result) => {
        handleGoogleSuccess(result);
      },
      (err) => {
        setIsGoogleLoading(false);
        setGoogleError(err || "Google sign-in could not be completed. Please try again.");
      }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    if (!fullName || !email || !password || !confirmPassword) {
      setErrorMessage("Please fill in all registration fields.");
      return;
    }

    if (password.length < 6) {
      setErrorMessage("Password must be at least 6 characters long.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match. Please re-enter.");
      return;
    }

    const cleanTitle = professionalTitle.trim();
    if (cleanTitle) {
      const titleWords = cleanTitle.split(/\s+/).filter(Boolean);
      if (titleWords.length > 3) {
        setErrorMessage("Professional title must be 3 words only (e.g. Political Correspondent).");
        return;
      }
    }

    setIsSubmitting(true);

    const parsedCoverageAreas = coverageAreasInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const validExpertise = expertiseSlots.map((s) => s.trim()).filter(Boolean).slice(0, 6);
    const finalCoverage = parsedCoverageAreas.length > 0 ? parsedCoverageAreas : (validExpertise.length > 0 ? validExpertise : undefined);
    const cleanCity = city.trim();
    const cleanCountry = country.trim();
    const cleanLocation = cleanCity && cleanCountry ? `${cleanCity}, ${cleanCountry}` : (cleanCity || cleanCountry || undefined);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName,
          email,
          password,
          yearsOfExperience: yearsOfExperience ? parseInt(yearsOfExperience, 10) : undefined,
          coverageAreas: finalCoverage,
          city: cleanCity || undefined,
          country: cleanCountry || undefined,
          location: cleanLocation,
          expertise: validExpertise.length > 0 ? validExpertise : undefined,
          quote: quote.trim() || undefined,
          title: cleanTitle || undefined,
          writerType: writerType === "Contributor" ? "Contributor" : "Staff",
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setErrorMessage(data.error || "Registration failed. Please check your information.");
        return;
      }

      const registeredUser = data.user;

      if (yearsOfExperience || finalCoverage || cleanLocation || validExpertise.length > 0 || quote.trim() || cleanTitle) {
        saveUserProfile({
          name: registeredUser.name,
          email: registeredUser.email,
          ...(cleanTitle ? { title: cleanTitle } : {}),
          writerType: writerType === "Contributor" ? "Contributor" : "Staff",
          ...(yearsOfExperience ? { yearsOfExperience: parseInt(yearsOfExperience, 10) } : {}),
          ...(finalCoverage ? { coverageAreas: finalCoverage } : {}),
          ...(cleanCity ? { city: cleanCity } : {}),
          ...(cleanCountry ? { country: cleanCountry } : {}),
          ...(cleanLocation ? { location: cleanLocation } : {}),
          ...(validExpertise.length > 0 ? { expertise: validExpertise } : {}),
          ...(quote.trim() ? { quote: quote.trim() } : {}),
        });
      }
      dispatchTabLogin({
        id: registeredUser.id,
        name: registeredUser.name,
        email: registeredUser.email,
        role: registeredUser.role,
        provider: registeredUser.provider || 'local',
      }, data.token);

      localStorage.setItem("dj_toast", `Welcome to London BigBen, ${registeredUser.name}! Account created.`);

      const targetDest = getRedirectDestination(registeredUser.role);
      setSuccessMessage(`✓ Account successfully created for ${registeredUser.name}! Opening ${targetDest}...`);
      setTimeout(() => {
        window.location.href = targetDest;
      }, 500);
    } catch (err: any) {
      setErrorMessage("Registration process failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-screen max-h-screen w-full bg-white flex font-sans text-slate-900 selection:bg-red-100 selection:text-red-900 overflow-hidden">
      {/* LEFT COLUMN: LONDON WALLPAPER (DESKTOP) */}
      <div className="hidden lg:block lg:w-1/2 relative h-full overflow-hidden border-r-[3px] border-[#BF1E2D]">
        <img
          src="/register_bg.webp"
          alt="London City - Big Ben & Westminster"
          className="absolute inset-0 w-full h-full object-cover object-left"
        />
      </div>

      {/* RIGHT COLUMN: REGISTER CARD */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-3 sm:p-4 lg:p-6 h-full bg-white overflow-hidden">
        <div className="w-full max-w-[420px] bg-white border border-slate-100/90 rounded-2xl p-5 sm:p-6 lg:p-7 shadow-[0_10px_40px_rgba(0,0,0,0.06)] font-sans text-slate-900 my-auto">

          {/* Logo & Corporate Title */}
          <div className="flex flex-col items-center mb-4 text-center">
            <Link href="/" className="inline-block hover:opacity-90 transition-opacity mb-2">
              <img
                src="/header_logo.svg"
                alt="London BigBen Network"
                className="h-7 sm:h-8 w-auto object-contain"
              />
            </Link>

            <h1 className="text-xl font-bold text-slate-900">Create your account</h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Join London BigBen Network.
            </p>
          </div>

          {/* Success Banner */}
          {successMessage && (
            <div className="mb-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold p-2.5 rounded-xl text-center shadow-xs flex items-center justify-center gap-2">
              <span className="text-base">✓</span>
              <span>{successMessage}</span>
            </div>
          )}

          {/* Error Banner */}
          {errorMessage && (
            <div className="mb-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold p-2.5 rounded-xl text-center shadow-xs flex items-center justify-center gap-2">
              <span className="text-base">⚠</span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Official Google Sign In Section */}
          <div className="w-full mb-3.5">
            <button
              onClick={handleGoogleSignIn}
              disabled={isSubmitting || isGoogleLoading}
              type="button"
              aria-label="Continue with Google"
              className="w-full h-10 flex items-center justify-center gap-3 bg-white hover:bg-slate-50/90 active:bg-slate-100 active:scale-[0.99] border border-slate-200 hover:border-slate-300 rounded-xl text-xs sm:text-sm font-semibold text-slate-700 hover:text-slate-900 shadow-2xs hover:shadow-xs transition-all duration-150 cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-300/40 focus:border-slate-400 disabled:opacity-60 disabled:cursor-not-allowed select-none"
            >
              {isGoogleLoading ? (
                <>
                  <svg className="animate-spin h-4 w-4 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span className="font-medium text-slate-600 text-xs sm:text-sm">Connecting to Google...</span>
                </>
              ) : (
                <>
                  <svg className="w-[18px] h-[18px] flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            {/* Error Message for Google Authentication */}
            {googleError && (
              <p className="mt-2 text-center text-xs font-medium text-rose-600 animate-in fade-in duration-150">
                {googleError}
              </p>
            )}
          </div>

          {/* Separator */}
          <div className="relative flex items-center mb-3.5">
            <div className="flex-grow border-t border-slate-200"></div>
            <span className="flex-shrink mx-3 text-[11px] font-medium text-slate-400">
              or register with email
            </span>
            <div className="flex-grow border-t border-slate-200"></div>
          </div>

          {/* Form Fields */}
          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-2.5">
            {/* Fake hidden inputs to trap browser autofill heuristics */}
            <input type="text" name="fake_autofill_email" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" autoComplete="off" />
            <input type="password" name="fake_autofill_password" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" autoComplete="new-password" />

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                FULL NAME
              </label>
              <input
                type="text"
                name="dj_register_name_no_autofill"
                autoComplete="off"
                placeholder="Enter your full name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                  PROFESSIONAL TITLE <span className="text-slate-400 font-normal lowercase">(for author card, max 3 words)</span>
                </label>
                <span className={`text-[10px] font-semibold ${
                  (professionalTitle.trim() ? professionalTitle.trim().split(/\s+/).filter(Boolean).length : 0) > 3
                    ? "text-red-500 font-bold"
                    : "text-slate-400"
                }`}>
                  {professionalTitle.trim() ? professionalTitle.trim().split(/\s+/).filter(Boolean).length : 0} / 3 words
                </span>
              </div>
              <input
                type="text"
                name="dj_register_title"
                autoComplete="off"
                placeholder="e.g. Political Correspondent (max 3 words)"
                value={professionalTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  const words = val.trim().split(/\s+/).filter(Boolean);
                  if (words.length <= 3 || val.endsWith(" ")) {
                    setProfessionalTitle(val);
                  } else {
                    setProfessionalTitle(words.slice(0, 3).join(" "));
                  }
                }}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                BUSINESS EMAIL ADDRESS
              </label>
              <input
                type="email"
                name="dj_register_email_no_autofill"
                autoComplete="off"
                placeholder="e.g. yourname@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                required
              />
            </div>

                        {/* Field: WRITER ACCOUNT TYPE */}
            <div className="pt-1">
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1.5">
                WRITER ACCOUNT TYPE <span className="text-slate-400 font-normal lowercase">(choose your publishing role)</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label
                  onClick={() => setWriterType("Staff")}
                  className={`p-3 rounded-xl border flex flex-col justify-between transition-all cursor-pointer ${
                    writerType === "Staff"
                      ? "border-[#BF1E2D] bg-red-50/20 ring-1 ring-red-100"
                      : "border-slate-200 hover:border-slate-300 bg-slate-50/30"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="register_writer_type"
                      checked={writerType === "Staff"}
                      onChange={() => setWriterType("Staff")}
                      className="mt-0.5 text-[#BF1E2D] focus:ring-[#BF1E2D]"
                    />
                    <div>
                      <span className="text-xs font-bold text-slate-900 block">Staff</span>
                      <p className="text-[10.5px] text-slate-500 mt-0.5 leading-snug">
                        Can submit articles anytime. Account will never be suspended.
                      </p>
                    </div>
                  </div>
                </label>

                <label
                  onClick={() => setWriterType("Contributor")}
                  className={`p-3 rounded-xl border flex flex-col justify-between transition-all cursor-pointer ${
                    writerType === "Contributor"
                      ? "border-[#BF1E2D] bg-red-50/20 ring-1 ring-red-100"
                      : "border-slate-200 hover:border-slate-300 bg-slate-50/30"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="register_writer_type"
                      checked={writerType === "Contributor"}
                      onChange={() => setWriterType("Contributor")}
                      className="mt-0.5 text-[#BF1E2D] focus:ring-[#BF1E2D]"
                    />
                    <div>
                      <span className="text-xs font-bold text-slate-900 block">Contributor</span>
                      <p className="text-[10.5px] text-slate-500 mt-0.5 leading-snug">
                        Must submit <strong>5 articles/week</strong> or account will be placed on hold.
                      </p>
                    </div>
                  </div>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                YEARS OF EXPERIENCE <span className="text-slate-400 font-normal lowercase">(for authors / journalists)</span>
              </label>
              <input
                type="number"
                min="0"
                max="75"
                name="dj_register_experience"
                autoComplete="off"
                placeholder="e.g. 12"
                value={yearsOfExperience}
                onChange={(e) => setYearsOfExperience(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  CITY <span className="text-slate-400 font-normal lowercase">(writer details)</span>
                </label>
                <input
                  type="text"
                  name="dj_register_city"
                  autoComplete="off"
                  placeholder="e.g. London"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  COUNTRY <span className="text-slate-400 font-normal lowercase">(writer details)</span>
                </label>
                <input
                  type="text"
                  name="dj_register_country"
                  autoComplete="off"
                  placeholder="e.g. United Kingdom"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                  AREAS OF EXPERTISE <span className="text-slate-400 font-normal lowercase">(6 slots for journalists / authors)</span>
                </label>
                <span className="text-[10px] text-slate-400 font-sans italic">Rated by admin only</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[0, 1, 2, 3, 4, 5].map((slotIdx) => (
                  <div key={slotIdx} className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10.5px] font-bold text-slate-400 font-mono">
                      #{slotIdx + 1}
                    </span>
                    <input
                      type="text"
                      placeholder={
                        [
                          "e.g. UK Politics",
                          "e.g. Parliamentary Affairs",
                          "e.g. International Relations",
                          "e.g. EU-UK Relations",
                          "e.g. Policy Analysis",
                          "e.g. Political Interviews",
                        ][slotIdx]
                      }
                      value={expertiseSlots[slotIdx] || ""}
                      onChange={(e) => {
                        const updated = [...expertiseSlots];
                        updated[slotIdx] = e.target.value;
                        setExpertiseSlots(updated);
                      }}
                      className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                    />
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-slate-400 mt-1.5 leading-tight">
                Add up to 6 expertise areas. Proficiency ratings (%) are officially evaluated and assigned by Editorial Administration.
              </p>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                ADDITIONAL COVERAGE AREAS <span className="text-slate-400 font-normal lowercase">(optional comma-separated)</span>
              </label>
              <input
                type="text"
                name="dj_register_coverage_areas"
                autoComplete="off"
                placeholder="e.g. Elections, Defence, Trade, Diplomacy"
                value={coverageAreasInput}
                onChange={(e) => setCoverageAreasInput(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
              />
              {coverageAreasInput.trim() && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {coverageAreasInput.split(",").map((t) => t.trim()).filter(Boolean).map((tag, i) => (
                    <span key={i} className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded-full text-[10.5px] text-slate-700 font-medium">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                PERSONAL QUOTE / STATEMENT <span className="text-slate-400 font-normal lowercase">(for author / journalist profile)</span>
              </label>
              <textarea
                rows={2}
                name="dj_register_quote"
                autoComplete="off"
                placeholder="e.g. Journalism has the power to inform, hold power to account and create a more open and informed society."
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
                className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white resize-y"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                CREATE PASSWORD
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  name="dj_register_pass_no_autofill"
                  autoComplete="new-password"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 pr-10 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer p-1"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L21 21m-14.772-14.772l3.472 3.472m3.472 3.472L17.772 17.772M12 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  )}
                </button>
              </div>
              <span className="text-[10px] text-slate-400 font-medium block mt-0.5">
                Use at least 8 characters.
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                CONFIRM PASSWORD
              </label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  name="dj_register_confirm_pass_no_autofill"
                  autoComplete="new-password"
                  placeholder="Confirm password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 pr-10 py-2 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#BF1E2D] focus:ring-1 focus:ring-red-100 transition-all bg-slate-50/30 focus:bg-white"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer p-1"
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                >
                  {showConfirmPassword ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L21 21m-14.772-14.772l3.472 3.472m3.472 3.472L17.772 17.772M12 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <div className="pt-1.5">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full bg-[#111827] hover:bg-[#1f2937] active:scale-[0.99] text-white font-semibold text-xs uppercase tracking-wider py-2.5 rounded-lg transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm"
              >
                {isSubmitting ? (
                  <>
                    <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    <span>CREATING ACCOUNT...</span>
                  </>
                ) : (
                  <span>CREATE ACCOUNT →</span>
                )}
              </button>
            </div>
          </form>

          <div className="mt-4 pt-2 text-center">
            <Link href="/login" className="text-xs text-slate-600 hover:text-slate-900 transition-colors font-medium">
              Already have an account? <span className="text-[#BF1E2D] font-bold hover:underline">Sign in</span>
            </Link>
          </div>

        </div>
      </div>
    </div>
  );
}
