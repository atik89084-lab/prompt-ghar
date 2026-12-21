const CLOUDINARY_CLOUD_NAME = "dwxhgon31";
const CLOUDINARY_UPLOAD_PRESET = "prompt";

export async function uploadMediaToCloudinary(file) {
  if (!file) {
    throw new Error("No media file selected.");
  }

  if (
    !CLOUDINARY_CLOUD_NAME ||
    CLOUDINARY_CLOUD_NAME === "YOUR_CLOUD_NAME" ||
    !CLOUDINARY_UPLOAD_PRESET ||
    CLOUDINARY_UPLOAD_PRESET === "YOUR_UNSIGNED_UPLOAD_PRESET"
  ) {
    throw new Error("Set your Cloudinary cloud name and unsigned upload preset in cloudinary-upload.js.");
  }

  const isVideo = file.type.startsWith("video/");
  const resourceType = isVideo ? "video" : "image";
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/${resourceType}/upload`;

  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      body: formData
    });
  } catch (networkErr) {
    throw new Error(
      networkErr?.message ? `Upload network error: ${networkErr.message}` : "Failed to fetch"
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.secure_url) {
    throw new Error(data?.error?.message || "Cloudinary upload failed.");
  }

  return {
    url: data.secure_url,
    mediaType: isVideo ? "video" : "image"
  };
}
