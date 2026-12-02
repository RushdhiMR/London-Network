import { requireRole } from "@/lib/rbac";
import { NextRequest, NextResponse } from "next/server";
import { isB2Configured, uploadToB2 } from "@/lib/backblaze";

function isSafeRemoteImageUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "::1" ||
      hostname === "169.254.169.254" ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".local")
    ) {
      return false;
    }
    // Block private IPv4 subnets
    if (
      /^10\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const fetchUrl = searchParams.get("fetchUrl");
  if (fetchUrl) {
    const rbac = await requireRole(request, "writer", "admin");
    if (!rbac.authorized) return rbac.response;

    if (!isSafeRemoteImageUrl(fetchUrl)) {
      return NextResponse.json(
        { success: false, error: "Invalid or restricted remote URL" },
        { status: 400 }
      );
    }

    try {
      const res = await fetch(fetchUrl, {
        headers: { "User-Agent": "LondonBigBen-Bot/1.0" },
      });
      const mime = res.headers.get("content-type") || "";
      if (!mime.startsWith("image/")) {
        return NextResponse.json(
          { success: false, error: "Remote resource is not a valid image" },
          { status: 400 }
        );
      }
      if (res.ok) {
        const arrayBuffer = await res.arrayBuffer();
        if (arrayBuffer.byteLength > 15 * 1024 * 1024) {
          return NextResponse.json(
            { success: false, error: "Remote image exceeds 15MB limit" },
            { status: 413 }
          );
        }
        const buffer = Buffer.from(arrayBuffer);
        const base64 = `data:${mime};base64,${buffer.toString("base64")}`;
        return NextResponse.json({ success: true, dataUrl: base64 });
      }
      return NextResponse.json({ success: false, error: "Failed to fetch remote image" }, { status: 502 });
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e?.message || "Error fetching remote image" }, { status: 500 });
    }
  }

  const configured = isB2Configured();
  return NextResponse.json({
    status: "ok",
    connected: configured,
    storage: configured ? "Backblaze B2 Cloud Storage" : "Local / DataURL Fallback",
    bucket: configured ? process.env.B2_BUCKET_NAME : null,
    endpoint: process.env.B2_ENDPOINT || "https://s3.us-east-005.backblazeb2.com",
    region: process.env.B2_REGION || "us-east-005",
    instructions: configured
      ? "Backblaze B2 is fully active and ready to receive media uploads and backups."
      : "To activate Backblaze B2, please set B2_KEY_ID, B2_APPLICATION_KEY, and B2_BUCKET_NAME in your environment variables.",
  });
}

import fs from "fs";
import path from "path";
import sharp from "sharp";

interface ValidatedFile {
  valid: boolean;
  category: "image" | "document" | "backup";
  mimeType: string;
  extension: string;
  error?: string;
}

function detectFileFormat(buffer: Buffer, requestedName: string): ValidatedFile {
  if (buffer.length < 4) {
    return { valid: false, category: "image", mimeType: "", extension: "", error: "File buffer is too small" };
  }

  // Block Windows PE (MZ: 0x4D, 0x5A) & Linux ELF (0x7F, 0x45, 0x4C, 0x46)
  if (buffer[0] === 0x4D && buffer[1] === 0x5A) {
    return { valid: false, category: "image", mimeType: "", extension: "", error: "Executable files are strictly forbidden." };
  }
  if (buffer[0] === 0x7F && buffer[1] === 0x45 && buffer[2] === 0x4C && buffer[3] === 0x46) {
    return { valid: false, category: "image", mimeType: "", extension: "", error: "Binary executable files are strictly forbidden." };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { valid: true, category: "image", mimeType: "image/jpeg", extension: ".jpg" };
  }

  // PNG: 89 50 4E 47 (\x89PNG)
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    return { valid: true, category: "image", mimeType: "image/png", extension: ".png" };
  }

  // WEBP: RIFF .... WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { valid: true, category: "image", mimeType: "image/webp", extension: ".webp" };
  }

  // GIF: GIF87a or GIF89a
  if (
    buffer.length >= 6 &&
    (buffer.toString("ascii", 0, 6) === "GIF87a" || buffer.toString("ascii", 0, 6) === "GIF89a")
  ) {
    return { valid: true, category: "image", mimeType: "image/gif", extension: ".gif" };
  }

  // AVIF: ....ftypavif or ftypmif1
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 4, 8) === "ftyp" &&
    (buffer.toString("ascii", 8, 12) === "avif" || buffer.toString("ascii", 8, 12) === "mif1")
  ) {
    return { valid: true, category: "image", mimeType: "image/avif", extension: ".avif" };
  }

  // PDF: %PDF
  if (buffer.toString("ascii", 0, 4) === "%PDF") {
    return { valid: true, category: "document", mimeType: "application/pdf", extension: ".pdf" };
  }

  // ZIP / DOCX: 50 4B 03 04
  if (buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04) {
    const lowerName = requestedName.toLowerCase();
    if (lowerName.endsWith(".docx")) {
      return { valid: true, category: "document", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: ".docx" };
    }
    if (lowerName.endsWith(".zip")) {
      return { valid: true, category: "backup", mimeType: "application/zip", extension: ".zip" };
    }
    return { valid: false, category: "document", mimeType: "", extension: "", error: "Unsupported archive or Office format" };
  }

  // DOC (Legacy Word): D0 CF 11 E0
  if (buffer[0] === 0xD0 && buffer[1] === 0xCF && buffer[2] === 0x11 && buffer[3] === 0xE0) {
    return { valid: true, category: "document", mimeType: "application/msword", extension: ".doc" };
  }

  // SVG: XML text
  const snippet = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("utf-8").toLowerCase();
  if (snippet.includes("<svg")) {
    if (snippet.includes("<script") || /on\w+\s*=/i.test(snippet) || snippet.includes("javascript:")) {
      return { valid: false, category: "image", mimeType: "", extension: "", error: "SVG contains unsafe script elements or event handlers." };
    }
    return { valid: true, category: "image", mimeType: "image/svg+xml", extension: ".svg" };
  }

  return { valid: false, category: "image", mimeType: "", extension: "", error: "Unsupported or unrecognized file format." };
}

export async function POST(request: NextRequest) {
  try {
    const rbac = await requireRole(request, "writer", "admin");
    if (!rbac.authorized) return rbac.response;
    const contentTypeHeader = request.headers.get("content-type") || "";

    let buffer: Buffer | null = null;
    let fileName = "file.webp";
    let mimeType = "image/webp";
    let folder = "uploads";
    let rawFallbackUrl = "";

    if (contentTypeHeader.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file") as File | null;
      folder = (formData.get("folder") as string) || "uploads";

      if (!file) {
        return NextResponse.json(
          { success: false, error: "No file was provided in form data" },
          { status: 400 }
        );
      }

      fileName = file.name || "upload.webp";
      mimeType = file.type || "image/webp";
      const arrayBuffer = await file.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    } else {
      // JSON body (supports base64 data URL or raw string)
      const body = await request.json();
      const dataUrl = body.dataUrl || body.image || body.file;
      folder = body.folder || "uploads";
      fileName = body.fileName || "upload.webp";
      mimeType = body.mimeType || "image/webp";

      if (!dataUrl) {
        return NextResponse.json(
          { success: false, error: "No dataUrl or image payload provided" },
          { status: 400 }
        );
      }

      rawFallbackUrl = dataUrl;

      // Extract base64 payload from data URL
      const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (matches) {
        mimeType = matches[1] || mimeType;
        buffer = Buffer.from(matches[2], "base64");
      } else if (dataUrl.startsWith("http://") || dataUrl.startsWith("https://") || dataUrl.startsWith("/uploads/")) {
        // Already a valid URL, return directly
        return NextResponse.json({
          success: true,
          url: dataUrl,
          storage: "remote",
        });
      } else {
        buffer = Buffer.from(dataUrl, "utf-8");
      }
    }

    if (!buffer || buffer.length === 0) {
      return NextResponse.json({ success: false, error: "Empty file payload provided." }, { status: 400 });
    }

    // Block unsafe file extensions
    const dangerousExtRegex = /\.(exe|bat|cmd|sh|php|phtml|pl|cgi|py|js|mjs|vbs|msi|dll|scr|com)$/i;
    if (dangerousExtRegex.test(fileName)) {
      return NextResponse.json({ success: false, error: "Executable or script uploads are strictly blocked." }, { status: 403 });
    }

    // Inspect file content & magic bytes
    const detected = detectFileFormat(buffer, fileName);
    if (!detected.valid) {
      return NextResponse.json({ success: false, error: detected.error || "Invalid or unsupported file format." }, { status: 400 });
    }

    // Size limit check: 10MB for images, 25MB for documents/backups
    const maxSize = detected.category === "image" ? 10 * 1024 * 1024 : 25 * 1024 * 1024;
    if (buffer.length > maxSize) {
      return NextResponse.json({
        success: false,
        error: `File size exceeds the allowed limit of ${maxSize / (1024 * 1024)}MB.`,
      }, { status: 413 });
    }

    // Image Optimization via Sharp (convert raster images to WebP, resize max 2400px)
    if (detected.category === "image" && detected.mimeType !== "image/svg+xml") {
      try {
        const optimizedBuffer = await sharp(buffer)
          .rotate()
          .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
          .webp({ quality: 82, effort: 4 })
          .toBuffer();

        buffer = optimizedBuffer;
        mimeType = "image/webp";
        fileName = fileName.replace(/\.[^/.]+$/, "") + ".webp";
      } catch (sharpErr) {
        console.warn("Sharp image optimization notice, retaining validated buffer:", sharpErr);
        mimeType = detected.mimeType;
      }
    } else {
      mimeType = detected.mimeType;
    }

    // Sanitize folder path to prevent directory traversal
    const sanitizedFolder = folder.replace(/[^a-zA-Z0-9_-]/g, "") || "uploads";

    // 1. Try uploading to Backblaze B2 Cloud Storage
    if (buffer && isB2Configured()) {
      try {
        const b2Res = await uploadToB2(buffer, fileName, mimeType, folder);
        if (b2Res.success && b2Res.url) {
          return NextResponse.json({
            success: true,
            url: b2Res.url,
            key: b2Res.key,
            bucket: b2Res.bucket,
            storage: "backblaze",
          });
        }
      } catch (b2Err) {
        console.warn("Backblaze B2 upload attempt notice:", b2Err);
      }
    }

    // 2. Save locally to public/uploads as fallback
    let localUrl = "";
    if (buffer) {
      try {
        const sanitizedFolder = folder.replace(/[^a-zA-Z0-9_-]/g, "") || "uploads";
        const uploadsDir = path.join(process.cwd(), "public", "uploads", sanitizedFolder);
        if (!fs.existsSync(uploadsDir)) {
          fs.mkdirSync(uploadsDir, { recursive: true });
        }
        const cleanExtMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
        const ext = cleanExtMatch ? `.${cleanExtMatch[1].toLowerCase()}` : ".webp";
        const rawBase = fileName.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").substring(0, 40) || "upload";
        const cleanFileName = `${Date.now()}-${rawBase}-${Math.random().toString(36).substring(2, 7)}${ext}`;
        const filePath = path.join(uploadsDir, cleanFileName);
        fs.writeFileSync(filePath, buffer);
        localUrl = `/uploads/${sanitizedFolder}/${cleanFileName}`;
      } catch (fsErr) {
        console.warn("Could not save local copy in public/uploads:", fsErr);
      }
    }

    if (localUrl) {
      return NextResponse.json({
        success: true,
        url: localUrl,
        storage: "local",
      });
    }

    // Return safe data URL fallback if local write failed
    return NextResponse.json({
      success: true,
      url: rawFallbackUrl || (buffer ? `data:${mimeType};base64,${buffer.toString("base64")}` : ""),
      storage: "fallback",
    });
  } catch (error: any) {
    console.error("API /api/upload error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Internal server error during upload" },
      { status: 500 }
    );
  }
}
