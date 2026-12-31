"use client";

// components/common/CharacterImage.tsx
import { useState } from "react";
import Image from "next/image";

interface CharacterImageProps {
    src?: string | null;
    alt: string;
    imageFocus?: string | null;
    /** Text used for the fallback initial when the portrait is missing or fails to load. */
    fallbackLabel?: string;
    fill?: boolean;
    width?: number;
    height?: number;
    className?: string;
    priority?: boolean;
    unoptimized?: boolean;
}

/**
 * Parses imageFocus string from MongoDB.
 * Supports formats: 
 * - "50% 18%" (position only)
 * - "50% 18% 1.5" (position + zoom scale)
 */
function parseImageFocus(imageFocus?: string | null) {
    if (!imageFocus) return { objectPosition: "50% 18%", scale: 0 };

    const parts = imageFocus.trim().split(" ");
    if (parts.length >= 3) {
        return {
            objectPosition: `${parts[0]} ${parts[1]}`,
            scale: parseFloat(parts[2]) || 0,
        };
    }
    return {
        objectPosition: imageFocus,
        scale: 0,
    };
}

export function CharacterImage({
    src,
    alt,
    imageFocus,
    fallbackLabel,
    fill = false,
    width = 800,
    height = 800,
    className = "",
    priority = false,
    unoptimized = true, // Default true for Pinterest/external hotlinks
}: CharacterImageProps) {
    const { objectPosition, scale } = parseImageFocus(imageFocus);
    const [failedSrc, setFailedSrc] = useState<string | null>(null);

    const normalizedSrc = src && src !== "-" && src.trim() !== "" ? src.trim() : "";
    const imageSrc = normalizedSrc && failedSrc !== normalizedSrc ? normalizedSrc : "";
    const fallbackInitial = (fallbackLabel || alt || "?").trim().charAt(0).toUpperCase() || "?";

    if (!imageSrc) {
        return (
            <span
                className={`relative block overflow-hidden ${className}`}
                role={alt ? "img" : undefined}
                aria-label={alt || undefined}
            >
                <span
                    className="flex h-full w-full items-center justify-center bg-muted text-xl font-semibold uppercase text-muted-foreground"
                    aria-hidden="true"
                >
                    {fallbackInitial}
                </span>
            </span>
        );
    }

    return (
        <span className={`relative block overflow-hidden ${className}`}>
            <span
                className="relative block w-full h-full transition-transform duration-200 bg-background"
                style={{
                    transform: scale > 1 ? `scale(${scale})` : undefined,
                    transformOrigin: objectPosition,
                }}
            >
                <Image
                    src={imageSrc}
                    alt={alt}
                    fill={fill}
                    width={!fill ? width : undefined}
                    height={!fill ? height : undefined}
                    priority={priority}
                    unoptimized={unoptimized}
                    onError={() => setFailedSrc(normalizedSrc)}
                    className="object-cover w-full h-full"
                    style={{ objectPosition }}
                />
            </span>
        </span>
    );
}