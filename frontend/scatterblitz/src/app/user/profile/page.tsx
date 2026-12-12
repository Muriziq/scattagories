"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FaUser,
  FaCamera,
  FaSpinner,
  FaTrophy,
  FaArrowLeft,
  FaCheckCircle,
  FaCalendarAlt,
  FaClock,
  FaExclamationTriangle,
  FaChevronLeft,
  FaChevronRight,
  FaTimes,
  FaEye,
  FaEdit,
  FaEnvelope,
  FaLock,
  FaSignOutAlt,
  FaTrashAlt,
  FaGamepad,
  FaMedal,
  FaPercent,
  FaFire,
} from "react-icons/fa";
import styles from "./profile.module.css";
import Toast from "../../components/Toast";
import Loading from "../../loading";
import Cropper, { Area } from "react-easy-crop";
import { API_BASE_URL } from "../../../config/api";
import { isValidEmail } from "../../utils/validation";
import {
  authFetch,
  getAccessToken,
  saveAccessToken,
  clearAccessToken,
  updateUserData,
} from "../../accessToken";

interface ProfileUser {
  id: string;
  username: string;
  email: string | null;
  is_email_verified: boolean;
  avatar_url: string | null;
  created_at: string;
}

interface ProfileStats {
  totalGames: number;
  totalWins: number;
  winRate: number;
  highScore: number;
  averageScore: number;
}

interface MatchHistoryItem {
  game_id: string;
  room_code: string;
  score: number;
  rank: number;
  is_winner: boolean;
  categories: string[];
  total_rounds: number;
  rounds_data?: Record<
    string,
    Record<string, Record<string, { answer: string; score: number }>>
  >;
  ended_at: string;
}

const getOrdinalParts = (n: number): { num: number; suffix: string } => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return { num: n, suffix: s[(v - 20) % 10] || s[v] || s[0] };
};

const getPlacementColor = (rank: number, isWinner: boolean): string => {
  if (isWinner || rank === 1) return "#4CAF50"; // Green
  if (rank === 2) return "#38bdf8"; // Sky Blue
  if (rank === 3) return "#fbbf24"; // Amber / Gold
  if (rank === 4) return "#fb923c"; // Orange
  return "var(--text-muted)";
};

export default function Profile() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [stats, setStats] = useState<ProfileStats | null>(null);

  // Match history state
  const [matches, setMatches] = useState<MatchHistoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMatches, setLoadingMatches] = useState(false);

  // Inspect Match state (Ternary view: full width inspect review vs profile content)
  const [inspectMatch, setInspectMatch] = useState<MatchHistoryItem | null>(null);
  const [inspectLetterIdx, setInspectLetterIdx] = useState(0);
  const [selectedInspectPlayer, setSelectedInspectPlayer] = useState<string>("");

  // Email verification resend state
  const [sendingVerification, setSendingVerification] = useState(false);

  // Avatar upload state
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Edit Profile Modal state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editUsername, setEditUsername] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editCurrentPassword, setEditCurrentPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Delete Account Modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Avatar Cropper Modal state
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [isCropping, setIsCropping] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const showToast = (text: string, type: "success" | "error") => {
    setToast({ text, type });
  };

  const fetchProfile = async () => {
    try {
      const res = await authFetch(`${API_BASE_URL}/user/profile`);
      const data = await res.json();
      if (res.ok && (data.user || data.success)) {
        setUser(data.user);
        setStats(data.stats);
      } else {
        showToast(data.message || "Failed to load profile", "error");
      }
    } catch (err) {
      console.error("Error loading profile:", err);
      showToast("Network error loading profile", "error");
    } finally {
      setLoading(false);
    }
  };

  const fetchMatches = async (cursor?: string, append: boolean = false) => {
    setLoadingMatches(true);
    try {
      const params = new URLSearchParams({ limit: "10" });
      if (cursor) params.set("cursor", cursor);
      const res = await authFetch(
        `${API_BASE_URL}/user/profile/matches?${params.toString()}`
      );
      const data = await res.json();
      if (res.ok && (data.matches || data.success)) {
        const newMatches: MatchHistoryItem[] = data.matches || [];
        setMatches((prev) => (append ? [...prev, ...newMatches] : newMatches));
        setHasMore(data.pagination?.hasMore || false);
      } else {
        showToast(data.message || "Failed to load match history", "error");
      }
    } catch (err) {
      console.error("Error loading matches:", err);
      showToast("Network error loading matches", "error");
    } finally {
      setLoadingMatches(false);
    }
  };

  useEffect(() => {
    fetchProfile();
    fetchMatches(undefined, false);
  }, []);

  const handleResendVerification = async () => {
    if (sendingVerification) return;
    setSendingVerification(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/user/sendVerification`, {
        method: "POST",
        body: JSON.stringify({ email: user?.email }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast("Verification email sent! Check your inbox.", "success");
      } else {
        showToast(data.message || "Could not resend email", "error");
      }
    } catch (err) {
      console.error("Resend error:", err);
      showToast("Network error resending verification", "error");
    } finally {
      setSendingVerification(false);
    }
  };

  /**
   * Cuts and compresses the user's selected crop area from the source image
   * using an HTML5 Canvas, outputting a 400x400 WebP blob ready for upload.
   */
  const getCroppedImgBlob = async (imageSrc: string, pixelCrop: Area): Promise<Blob> => {
    const image = new Image();
    image.src = imageSrc;
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
    });

    const canvas = document.createElement("canvas");
    const targetSize = 400;
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not get canvas context");

    ctx.drawImage(
      image,
      pixelCrop.x,
      pixelCrop.y,
      pixelCrop.width,
      pixelCrop.height,
      0,
      0,
      targetSize,
      targetSize
    );

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Canvas crop failed"));
        },
        "image/webp",
        0.85
      );
    });
  };

  const onCropComplete = (_: Area, croppedAreaPixels: Area) => {
    setCroppedAreaPixels(croppedAreaPixels);
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Allowed extensions and MIME types matching backend upload whitelist
    const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".jfif"];
    const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    const isAllowedExt = allowedExtensions.includes(ext);
    const isAllowedMime = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ].includes(file.type.toLowerCase());

    if (!isAllowedExt && !isAllowedMime) {
      showToast("Only JPEG, PNG, WEBP, GIF, and JFIF image files are allowed", "error");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    // 2MB limit as requested
    if (file.size > 2 * 1024 * 1024) {
      showToast("Image must be smaller than 2MB", "error");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    // Pre-shrink image first (max 800px) so large photos do not lag in the cropper
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 800;
      let width = bitmap.width;
      let height = bitmap.height;

      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
        setCropImageSrc(dataUrl);
        setCrop({ x: 0, y: 0 });
        setZoom(1);
        return;
      }
    } catch {
      // Fallback to FileReader if createImageBitmap is not supported
    }

    const reader = new FileReader();
    reader.onload = () => {
      setCropImageSrc(reader.result as string);
      setCrop({ x: 0, y: 0 });
      setZoom(1);
    };
    reader.readAsDataURL(file);
  };

  const handleApplyCrop = async () => {
    if (!cropImageSrc || !croppedAreaPixels) return;

    setIsCropping(true);
    setUploadingAvatar(true);
    const previousAvatar = user?.avatar_url ?? null;

    try {
      const croppedBlob = await getCroppedImgBlob(cropImageSrc, croppedAreaPixels);
      const previewUrl = URL.createObjectURL(croppedBlob);
      setUser((prev) => (prev ? { ...prev, avatar_url: previewUrl } : null));

      // Close modal immediately so user sees optimistic result
      setCropImageSrc(null);

      const formData = new FormData();
      formData.append("avatar", croppedBlob, "avatar.webp");

      const res = await authFetch(`${API_BASE_URL}/user/profile/avatar`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (res.ok && (data.avatar_url || data.success || data.user)) {
        const rawNewAvatar = (data.avatar_url || data.user?.avatar_url) ?? null;
        const newAvatar = rawNewAvatar
          ? `${rawNewAvatar}${rawNewAvatar.includes("?") ? "&" : "?"}t=${Date.now()}`
          : null;

        setUser((prev) => (prev ? { ...prev, avatar_url: newAvatar } : null));
        updateUserData({ avatar_url: newAvatar });
        if (data.accessToken) {
          saveAccessToken(data.accessToken);
        }
        showToast("Avatar updated successfully!", "success");
        setTimeout(() => URL.revokeObjectURL(previewUrl), 2000);
      } else {
        // Rollback preview on error
        setUser((prev) => (prev ? { ...prev, avatar_url: previousAvatar } : null));
        URL.revokeObjectURL(previewUrl);
        showToast(data.message || "Avatar upload failed", "error");
      }
    } catch (err) {
      setUser((prev) => (prev ? { ...prev, avatar_url: previousAvatar } : null));
      console.error("Avatar crop/upload error:", err);
      showToast("Error processing and uploading image", "error");
    } finally {
      setIsCropping(false);
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleCancelCrop = () => {
    setCropImageSrc(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleOpenEditModal = () => {
    setEditUsername(user?.username || "");
    setEditEmail(user?.email || "");
    setEditCurrentPassword("");
    setShowEditModal(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;

    const trimmedUsername = editUsername.trim();
    const trimmedEmail = editEmail.trim();

    if (!trimmedUsername && !trimmedEmail) {
      showToast("Please provide a username or email to update", "error");
      return;
    }

    if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      showToast("Please enter a valid email address", "error");
      return;
    }

    if (!editCurrentPassword) {
      showToast("Current password is required to save changes", "error");
      return;
    }

    setSavingProfile(true);
    try {
      const payload: Record<string, string> = {
        currentPassword: editCurrentPassword,
      };
      if (trimmedUsername && trimmedUsername !== user?.username) {
        payload.username = trimmedUsername;
      }
      if (trimmedEmail && trimmedEmail.toLowerCase() !== (user?.email || "").toLowerCase()) {
        payload.email = trimmedEmail;
      }

      if (!payload.username && !payload.email) {
        setShowEditModal(false);
        showToast("No changes detected", "error");
        setSavingProfile(false);
        return;
      }

      const res = await authFetch(`${API_BASE_URL}/user/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (res.ok && data.user) {
        setUser((prev) => (prev ? { ...prev, ...data.user } : data.user));
        updateUserData({
          username: data.user.username,
          avatar_url: data.user.avatar_url,
        });

        if (data.accessToken) {
          saveAccessToken(data.accessToken);
        }

        showToast(data.message || "Profile updated successfully!", "success");
        setShowEditModal(false);
      } else {
        showToast(data.message || "Failed to update profile", "error");
      }
    } catch (err) {
      console.error("Profile update error:", err);
      showToast("Network error updating profile", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch(`${API_BASE_URL}/user/logout`, {
        method: "POST",
        credentials: "include",
      });
    } catch (err) {
      console.error("Sign out error:", err);
    } finally {
      clearAccessToken();
      router.push("/");
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deletingAccount) return;

    if (!isGuest && !deletePassword.trim()) {
      showToast("Please enter your current password to confirm deletion", "error");
      return;
    }

    setDeletingAccount(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/user/delete`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await res.json();

      if (res.ok) {
        clearAccessToken();
        setShowDeleteModal(false);
        router.push("/user/login?deleted=true");
      } else {
        showToast(data.message || "Failed to delete account", "error");
      }
    } catch (err) {
      console.error("Delete account error:", err);
      showToast("Network error deleting account", "error");
    } finally {
      setDeletingAccount(false);
    }
  };

  const [inspectLoadingId, setInspectLoadingId] = useState<string | null>(null);

  const openInspectView = async (match: MatchHistoryItem) => {
    if (inspectLoadingId) return; // Prevent duplicate concurrent requests
    setInspectLetterIdx(0);
    window.scrollTo({ top: 0, behavior: "smooth" });

    // If rounds_data is already cached on match item, open immediately
    if (match.rounds_data && Object.keys(match.rounds_data).length > 0) {
      setInspectMatch(match);
      const firstLetter = Object.keys(match.rounds_data)[0];
      const players = firstLetter ? Object.keys(match.rounds_data[firstLetter] || {}) : [];
      if (user?.username && players.includes(user.username)) {
        setSelectedInspectPlayer(user.username);
      } else {
        setSelectedInspectPlayer(players[0] || "");
      }
      return;
    }

    // Otherwise, fetch single match details on-demand with button disabled
    setInspectLoadingId(match.game_id);
    try {
      const res = await authFetch(`${API_BASE_URL}/user/profile/matches/${match.game_id}`);
      if (res.ok) {
        const data = await res.json();
        const fullMatch: MatchHistoryItem = {
          ...match,
          ...data.match,
        };

        // Cache in matches state so subsequent inspects of this match are instant
        setMatches((prev) =>
          prev.map((m) => (m.game_id === match.game_id ? fullMatch : m))
        );

        setInspectMatch(fullMatch);
        if (fullMatch.rounds_data) {
          const firstLetter = Object.keys(fullMatch.rounds_data)[0];
          const players = firstLetter ? Object.keys(fullMatch.rounds_data[firstLetter] || {}) : [];
          if (user?.username && players.includes(user.username)) {
            setSelectedInspectPlayer(user.username);
          } else {
            setSelectedInspectPlayer(players[0] || "");
          }
        }
      } else {
        showToast("Could not load match details", "error");
      }
    } catch (err) {
      console.error("Inspect match error:", err);
      showToast("Network error loading match details", "error");
    } finally {
      setInspectLoadingId(null);
    }
  };

  const isGuest = !user?.email;

  // Rounds data navigation for Inspect View
  const letters = inspectMatch?.rounds_data ? Object.keys(inspectMatch.rounds_data) : [];
  const activeLetter = letters[inspectLetterIdx] || "";
  const roundLetterSubmissions =
    (inspectMatch?.rounds_data && activeLetter && inspectMatch.rounds_data[activeLetter]) || {};
  const availablePlayers = Object.keys(roundLetterSubmissions);
  const currentPlayer = selectedInspectPlayer || availablePlayers[0] || user?.username || "";
  const playerAnswers = roundLetterSubmissions[currentPlayer] || {};
  const categoriesList =
    inspectMatch?.categories && inspectMatch.categories.length > 0
      ? inspectMatch.categories
      : Object.keys(playerAnswers);

  if (loading) {
    return <Loading />;
  }

  return (
    <main className={styles.main}>

      {inspectMatch ? (
        /* ================= FULL-WIDTH INSPECT MATCH VIEW ================= */
        <section className={styles.inspectSection}>
          <div className={styles.topNav}>
            <button
              type="button"
              onClick={() => setInspectMatch(null)}
              className={styles.backButton}
            >
              <FaArrowLeft /> Back to Profile
            </button>
          </div>

          <div className={styles.reviewContainer}>
            <div className={styles.reviewHeader}>
              <div className={styles.reviewTitleBox}>
                <h2 className={styles.reviewTitle}>
                  Reviewing:{" "}
                  <span style={{ color: "var(--amber)" }}>
                    {currentPlayer ? String(currentPlayer).toUpperCase() : ""}
                  </span>
                </h2>
                <span className={styles.roundLetterBadgePlain}>
                  Match #{inspectMatch.room_code} • Round {inspectLetterIdx + 1} of{" "}
                  {letters.length || 1} • Letter "{activeLetter}"
                </span>
              </div>
              
            </div>

            {/* PLAYER TABS: View self or inspect opponents */}
            {availablePlayers.length > 1 && (
              <div className={styles.playerTabList}>
                {availablePlayers.map((uname) => (
                  <button
                    key={uname}
                    type="button"
                    className={`${styles.playerTab} ${
                      currentPlayer === uname ? styles.playerTabActive : ""
                    }`}
                    onClick={() => setSelectedInspectPlayer(uname)}
                  >
                    {uname === user?.username ? "My Answers" : uname}
                  </button>
                ))}
              </div>
            )}

            {/* CATEGORIES & SCORES BREAKDOWN */}
            <div className={styles.reviewCategoryGrid}>
              {categoriesList.map((cat, cIdx) => {
                const entry = playerAnswers[cat] || { answer: "", score: 0 };
                const rawAns = entry.answer || "";
                const score = entry.score || 0;

                let badgeColor = "#777777";
                let badgeText = "0 pts";
                if (score === 5) {
                  badgeColor = "#4CAF50";
                  badgeText = "+5 pts";
                } else if (score > 0) {
                  badgeColor = "#8BC34A";
                  badgeText = `+${score} pts`;
                } else if (rawAns) {
                  badgeColor = "#F44336";
                  badgeText = "0 pts";
                }

                return (
                  <label
                    key={cIdx}
                    className={styles.reviewDiv}
                    style={{ borderColor: badgeColor }}
                  >
                    <span className={styles.reviewCategoryLabel}>{cat}</span>
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={rawAns || "No answer"}
                      className={styles.reviewInput}
                    />
                    <span
                      className={styles.reviewScoreBadge}
                      style={{ color: badgeColor, borderColor: badgeColor }}
                    >
                      {badgeText}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* ROUND PAGING NAVIGATION FOOTER */}
            <div className={styles.reviewNavFooter}>
              {inspectLetterIdx > 0 && (
                <button
                  type="button"
                  className={styles.navRoundBtn}
                  onClick={() => setInspectLetterIdx((prev) => Math.max(0, prev - 1))}
                >
                  <FaChevronLeft /> Back
                </button>
              )}

              {inspectLetterIdx >= letters.length - 1 ? (
                <button
                  type="button"
                  className={styles.stopReviewBtn}
                  onClick={() => setInspectMatch(null)}
                >
                  Stop Review
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.navRoundBtn}
                  onClick={() =>
                    setInspectLetterIdx((prev) => Math.min(letters.length - 1, prev + 1))
                  }
                >
                  <FaChevronRight /> Next
                </button>
              )}
            </div>
          </div>
        </section>
      ) : (
        /* ================= REGULAR PROFILE VIEW ================= */
        <>
          {/* TOP NAVIGATION BAR */}
          <div className={styles.topNav}>
            <button type="button" onClick={() => router.push("/")} className={styles.backButton}>
              <FaArrowLeft /> Back
            </button>
          </div>

          <div className={styles.profileContent}>
            {/* GUEST BANNER */}
            {isGuest && (
            <div className={styles.guestBanner}>
              <div className={styles.guestBannerText}>
                <FaFire className={styles.bannerIconGuest} />
                <span>
                  <strong>Playing as Guest:</strong> Upgrade to a permanent account to keep your win records, customize your avatar, and enter the leaderboard!
                </span>
              </div>
              <Link href="/user/convert-guest" className={styles.guestConvertBtn}>
                Convert Guest Account
              </Link>
            </div>
          )}

          {/* UNVERIFIED EMAIL BANNER */}
          {!isGuest && user && !user.is_email_verified && (
            <div className={styles.verifyBanner}>
              <div className={styles.guestBannerText}>
                <FaExclamationTriangle className={styles.bannerIcon} />
                <span>
                  Your email address ({user.email}) is not verified yet. Please check your inbox to confirm your account.
                </span>
              </div>
              <button
                type="button"
                className={styles.resendBtn}
                onClick={handleResendVerification}
                disabled={sendingVerification}
              >
                {sendingVerification ? (
                  <>
                    <FaSpinner className="spin" style={{ marginRight: "0.4rem" }} /> Sending...
                  </>
                ) : (
                  "Resend Verification"
                )}
              </button>
            </div>
          )}

          {/* USER INFO PROFILE HEADER CARD */}
          <section className={styles.profileHeaderCard}>
            {/* Top banner background half */}
            <div className={styles.profileBannerCover} />

            {/* Profile main identity row */}
            <div className={styles.profileIdentityRow}>
              {/* Circular interactive avatar positioned half over the cover banner */}
              <div
                className={`${styles.avatarContainer} ${
                  uploadingAvatar ? styles.avatarContainerLoading : ""
                }`}
                onClick={() => {
                  if (!uploadingAvatar) fileInputRef.current?.click();
                }}
                title="Click to change avatar"
              >
                {user?.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.username || "Avatar"}
                    className={styles.userImage}
                  />
                ) : (
                  <div className={styles.avatarFallback}>
                    <FaUser className={styles.userIcon} />
                  </div>
                )}

                <div className={styles.avatarOverlay}>
                  {uploadingAvatar ? (
                    <FaSpinner className="spin" size={20} />
                  ) : (
                    <>
                      <FaCamera size={18} />
                      <span>Change</span>
                    </>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif,.jfif"
                  className={styles.fileInput}
                  onChange={handleAvatarFileChange}
                />
              </div>

              {/* Profile details block */}
              <div className={styles.profileDetailsBlock}>
                {/* Top section: Username, email, join date (Inside vibrant banner on mobile) */}
                <div className={styles.profileTopMeta}>
                  <h1 className={styles.username}>{user?.username || "Player"}</h1>

                  <div className={styles.userMetaBadges}>
                    {!isGuest && user?.email && (
                      <div className={styles.emailContainer}>
                        <span className={styles.userEmail}>
                          <FaEnvelope style={{ marginRight: "0.35rem", color: "var(--amber)" }} />
                          {user.email}
                        </span>
                      </div>
                    )}

                    <span className={styles.joinDate}>
                      <FaCalendarAlt style={{ marginRight: "0.35rem", color: "var(--amber)" }} />
                      Joined {user?.created_at ? new Date(user.created_at).toLocaleDateString() : "Recently"}
                    </span>
                  </div>
                </div>

                {/* Bottom section: Action buttons in a row (Outside banner on dark background) */}
                <div className={styles.profileActionsRow}>
                  {!isGuest && (
                    <button
                      type="button"
                      className={styles.editProfileBtn}
                      onClick={handleOpenEditModal}
                      title="Edit profile details"
                    >
                      <FaEdit /> Edit Profile
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSignOut}
                    disabled={signingOut}
                    className={styles.signOutBtn}
                    title="Sign out of your account"
                  >
                    {signingOut ? (
                      <FaSpinner className="spin" size={13} />
                    ) : (
                      <>
                        <FaSignOutAlt /> Sign Out
                      </>
                    )}
                  </button>

                  {!isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeletePassword("");
                        setShowDeleteModal(true);
                      }}
                      className={styles.deleteAccountBtn}
                      title="Permanently delete your account"
                    >
                      <FaTrashAlt /> Delete Account
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* LIFETIME STATS CARDS */}
          <section className={styles.statsSection}>
            <div className={styles.statCard}>
              <FaGamepad className={styles.statIcon} />
              <div className={styles.statText}>
                <strong>{stats?.totalGames ?? 0}</strong>
                <span>Matches Played</span>
              </div>
            </div>

            <div className={styles.statCard}>
              <FaMedal className={styles.statIcon} />
              <div className={styles.statText}>
                <strong>{stats?.totalWins ?? 0}</strong>
                <span>Total Victories</span>
              </div>
            </div>

            <div className={styles.statCard}>
              <FaPercent className={styles.statIcon} />
              <div className={styles.statText}>
                <strong>{stats?.winRate ?? 0}%</strong>
                <span>Win Rate</span>
              </div>
            </div>

            <div className={styles.statCard}>
              <FaTrophy className={styles.statIcon} />
              <div className={styles.statText}>
                <strong>{stats?.highScore ?? 0} pts</strong>
                <span>High Score</span>
              </div>
            </div>
          </section>

          {/* MATCH HISTORY */}
          <section className={styles.historySection}>
            <div className={styles.tableContainer}>
              <table className={styles.historyTable}>
                <thead className={styles.tableHead}>
                  <tr className={styles.tableHeaderRow}>
                    <th className={styles.tableHeaderCell}>Room Code</th>
                    <th className={styles.tableHeaderCell}>Date & Time</th>
                    <th className={styles.tableHeaderCell}>Placement</th>
                    <th className={styles.tableHeaderCell}>Final Score</th>
                    <th className={styles.tableHeaderCell}>Rounds</th>
                    <th className={styles.tableHeaderCell}>Categories</th>
                    <th className={styles.tableHeaderCell} style={{ textAlign: "center" }}>Inspect</th>
                  </tr>
                </thead>
                <tbody className={styles.tableBody}>
                  {matches.length === 0 ? (
                    <tr>
                      <td colSpan={7} className={styles.emptyState}>
                        <div className={styles.emptyStateContent}>
                          <FaTrophy size={36} style={{ color: "var(--amber)", opacity: 0.6 }} />
                          <p>No matches recorded yet. Jump into a room and play a round!</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    matches.map((item, idx) => {
                      const is1st = item.is_winner || item.rank === 1;
                      const dateObj = item.ended_at ? new Date(item.ended_at) : null;
                      const dateStr = dateObj
                        ? `${dateObj.toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })} • ${dateObj.toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`
                        : "—";

                      const rankNum = item.rank || (is1st ? 1 : 0);
                      const placementColor = getPlacementColor(rankNum, is1st);

                      const roundCount = item.total_rounds || 1;
                      const roundsLabel = `${roundCount}`;

                      const hasRoundsData =
                        item.rounds_data && Object.keys(item.rounds_data).length > 0;

                      return (
                        <tr key={item.game_id || idx} className={styles.tableRow}>
                          <td className={styles.tableCell}>
                            <span className={styles.roomCodeBadge}>#{item.room_code || "ROOM"}</span>
                          </td>
                          <td className={styles.tableCell}>
                            <span className={styles.dateTimeCell}>
                              <FaClock size={12} style={{ color: "var(--amber)", opacity: 0.8 }} />
                              {dateStr}
                            </span>
                          </td>
                          <td className={styles.tableCell}>
                            {rankNum > 0 ? (
                              <span className={styles.scoreText}>
                                {getOrdinalParts(rankNum).num}
                                <sup className={styles.ordinalSuffix}>
                                  {getOrdinalParts(rankNum).suffix}
                                </sup>
                              </span>
                            ) : (
                              <span className={styles.placementText}>Finished</span>
                            )}
                          </td>
                          <td className={styles.tableCell}>
                            <span className={styles.scoreText}>{item.score}</span> <span style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>pts</span>
                          </td>
                          <td className={styles.tableCell}>
                            <span className={styles.roundsText}>{roundsLabel}</span>
                          </td>
                          <td className={styles.tableCell}>
                            {item.categories && item.categories.length > 0 ? (
                              <div className={styles.categoryPillsWrapper}>
                                {item.categories.map((c, cIdx) => (
                                  <span key={cIdx} className={styles.categoryPill}>
                                    {c}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-dim)", fontSize: "0.8rem" }}>—</span>
                            )}
                          </td>
                          <td className={`${styles.tableCell} ${styles.tableCellCenter}`} style={{ textAlign: "center" }}>
                            <button
                              type="button"
                              className={styles.inspectBtn}
                              onClick={() => openInspectView(item)}
                              disabled={Boolean(inspectLoadingId)}
                              title={inspectLoadingId === item.game_id ? "Loading match..." : "Inspect Match"}
                              aria-label="Inspect Match"
                            >
                              <FaEye />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {hasMore && (
              <button
                type="button"
                className={styles.loadMoreBtn}
                onClick={() => {
                  const lastMatch = matches[matches.length - 1] as (MatchHistoryItem & { created_at?: string }) | undefined;
                  fetchMatches(lastMatch?.created_at || lastMatch?.ended_at, true);
                }}
                disabled={loadingMatches}
              >
                {loadingMatches ? (
                  <>
                    <FaSpinner className="spin" style={{ marginRight: "0.5rem" }} /> Loading...
                  </>
                ) : (
                  "Load More Matches"
                )}
              </button>
            )}
          </section>
          </div>
        </>
      )}

      {/* EDIT PROFILE MODAL */}
      {showEditModal && (
        <div className={styles.modalOverlay} onClick={() => !savingProfile && setShowEditModal(false)}>
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 className={styles.modalTitle}>
                <FaEdit style={{ color: "var(--amber)", marginRight: "0.5rem" }} />
                Edit Profile
              </h2>
              <button
                type="button"
                className={styles.modalCloseIconBtn}
                onClick={() => !savingProfile && setShowEditModal(false)}
                disabled={savingProfile}
              >
                <FaTimes />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className={styles.editForm}>
              <div className={styles.inputGroup}>
                <label className={styles.inputLabel}>Username</label>
                <div className={styles.inputWrapper}>
                  <FaUser className={styles.fieldIcon} />
                  <input
                    type="text"
                    className={styles.textInput}
                    value={editUsername}
                    onChange={(e) => setEditUsername(e.target.value)}
                    placeholder="Enter new username"
                    maxLength={30}
                    required
                    disabled={savingProfile}
                  />
                </div>
              </div>

              <div className={styles.inputGroup}>
                <label className={styles.inputLabel}>Email Address</label>
                <div className={styles.inputWrapper}>
                  <FaEnvelope className={styles.fieldIcon} />
                  <input
                    type="email"
                    className={styles.textInput}
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    placeholder="Enter new email address"
                    required
                    disabled={savingProfile}
                  />
                </div>
              </div>

              <div className={styles.inputGroup}>
                <label className={styles.inputLabel}>Current Password</label>
                <div className={styles.inputWrapper}>
                  <FaLock className={styles.fieldIcon} />
                  <input
                    type="password"
                    className={styles.textInput}
                    value={editCurrentPassword}
                    onChange={(e) => setEditCurrentPassword(e.target.value)}
                    placeholder="Enter current password to save changes"
                    required
                    disabled={savingProfile}
                  />
                </div>
              </div>

              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={() => setShowEditModal(false)}
                  disabled={savingProfile}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={styles.submitBtn}
                  disabled={savingProfile}
                >
                  {savingProfile ? (
                    <>
                      <FaSpinner className="spin" style={{ marginRight: "0.5rem" }} />
                      Saving...
                    </>
                  ) : (
                    "Save Changes"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE ACCOUNT MODAL */}
      {showDeleteModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => !deletingAccount && setShowDeleteModal(false)}
        >
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 className={styles.modalTitle} style={{ color: "#ef4444" }}>
                <FaTrashAlt style={{ marginRight: "0.5rem" }} />
                Delete Account
              </h2>
              <button
                type="button"
                className={styles.modalCloseIconBtn}
                onClick={() => !deletingAccount && setShowDeleteModal(false)}
                disabled={deletingAccount}
                title="Close"
              >
                <FaTimes />
              </button>
            </div>

            <form onSubmit={handleDeleteAccount} className={styles.editForm}>
              <p style={{ color: "var(--text-secondary)", lineHeight: "1.6", margin: "0 0 0.5rem 0", fontSize: "0.95rem" }}>
                Are you sure you want to delete your account? This action is <strong>permanent</strong>.
                Your profile, stats, and saved credentials will be deactivated immediately and purged in 30 days.
              </p>

              {!isGuest && (
                <div className={styles.inputGroup}>
                  <label className={styles.inputLabel}>
                    Confirm Password <span style={{ color: "var(--blood-orange)" }}>*</span>
                  </label>
                  <div className={styles.inputWrapper}>
                    <FaLock className={styles.fieldIcon} />
                    <input
                      type="password"
                      className={styles.textInput}
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Enter current password to confirm deletion"
                      required
                      disabled={deletingAccount}
                    />
                  </div>
                </div>
              )}

              <div className={styles.modalActions}>
                <button
                  type="submit"
                  className={styles.deleteConfirmBtn}
                  disabled={deletingAccount}
                >
                  {deletingAccount ? (
                    <>
                      <FaSpinner className="spin" style={{ marginRight: "0.5rem" }} />
                      Deleting...
                    </>
                  ) : (
                    "Delete"
                  )}
                </button>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={() => setShowDeleteModal(false)}
                  disabled={deletingAccount}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AVATAR CROPPER MODAL */}
      {cropImageSrc && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard} style={{ maxWidth: "440px", gap: "0.85rem" }}>
            <div className={styles.cropContainer}>
              <Cropper
                image={cropImageSrc}
                crop={crop}
                zoom={zoom}
                aspect={1}
                cropShape="round"
                showGrid={false}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={onCropComplete}
              />
            </div>

            <div className={styles.cropControls}>
              <span className={styles.zoomLabel}>Zoom:</span>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className={styles.zoomSlider}
                disabled={isCropping}
              />
            </div>

            <div className={styles.modalActions} style={{ gap: "0.5rem", paddingTop: "0.25rem" }}>
              <button
                type="button"
                className={styles.saveCropBtn}
                onClick={handleApplyCrop}
                disabled={isCropping}
              >
                {isCropping ? (
                  <>
                    <FaSpinner className="spin" /> Uploading...
                  </>
                ) : (
                  "Save Avatar"
                )}
              </button>
              <button
                type="button"
                className={styles.cancelCropBtn}
                onClick={handleCancelCrop}
                disabled={isCropping}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST FEEDBACK WITH TIMER PROGRESS BAR */}
      <Toast
        message={toast?.text || null}
        type={toast?.type || "error"}
        duration={2000}
        onClose={() => setToast(null)}
      />
    </main>
  );
}
