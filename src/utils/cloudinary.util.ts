import { randomUUID } from "crypto";
import { cloudinary } from "@/configs/cloudinary.config";
import { ResourceType } from "cloudinary";

/** A file already written to disk by formidable (`filepath`) or multer (`path`). */
type UploadedFile = {
  filepath?: string;
  path?: string;
  originalFilename?: string | null;
  originalname?: string;
};

const DATA_URI = /^data:[\w.+-]+\/[\w.+-]+(;[\w.+-]+=[\w.+-]+)*;base64,/i;
const REMOTE_URL = /^https?:\/\//i;

/**
 * Strings from request bodies must be inline content (data URI) or a remote URL.
 * Anything else would be read by the Cloudinary SDK as a path on this server,
 * which would let a caller upload (and so read) any server file.
 */
export const isUploadableString = (value: string) =>
  DATA_URI.test(value) || REMOTE_URL.test(value);

export const uploadToCloudinary = async (
  file: UploadedFile | string,
  folder: string,
  publicId?: string
) => {
  if (typeof file === "string") {
    if (!isUploadableString(file)) {
      throw new Error("Unsupported upload source: expected a base64 data URI or an http(s) URL");
    }
    return await cloudinary.uploader.upload(file, {
      public_id: publicId,
      resource_type: "auto",
      folder,
    });
  }

  // Handle file object (Formidable or Multer)
  const filePath = file.filepath || file.path;
  const originalName = file.originalFilename || file.originalname || "file";
  
  if (!filePath) {
    throw new Error("File path is missing from upload object");
  }

  const lastDotIndex = originalName.lastIndexOf(".");
  const fileName = lastDotIndex !== -1 ? originalName.substring(0, lastDotIndex) : originalName;
  // A random suffix keeps two uploads with the same name (from different organizations) from overwriting each other.
  const cleanPublicId = publicId?.replace(`${folder}/`, "") ?? `${fileName}_${randomUUID().slice(0, 8)}`;

  return await cloudinary.uploader.upload(filePath, {
    public_id: cleanPublicId,
    resource_type: "auto",
    folder,
  });
};

export const deleteSingleResouceFromCloudinary = (
  publicId: string,
  resource_type: ResourceType
) => {
  type DestroyResponse = { result: "not found" | "ok" };
  return new Promise<DestroyResponse["result"]>(async (resolve, reject) => {
    cloudinary.uploader
      .destroy(publicId, { resource_type })
      .then(({ result }: DestroyResponse) => {
        resolve(result);
      })
      .catch(() => {
        reject(`Image with public id ${publicId} not found.`);
      });
  });
};
