import { Crosshair } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getWeaponProfile, resolvePublicAssetUrl, type WeaponId } from '../types/bodycam';

interface WeaponProfileImageProps {
  weaponId: WeaponId;
  className?: string;
  imgClassName?: string;
  alt?: string;
}

export function WeaponProfileImage({
  weaponId,
  className = '',
  imgClassName = '',
  alt,
}: WeaponProfileImageProps) {
  const profile = getWeaponProfile(weaponId);
  const src = resolvePublicAssetUrl(profile.imageUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [src]);

  const isFailed = failedSrc === src;

  return (
    <div
      className={`relative overflow-hidden bg-[#0b0f17] flex items-center justify-center select-none ${className}`}
    >
      {!isFailed ? (
        <img
          src={src}
          alt={alt ?? profile.name}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedSrc(src)}
          className={`w-full h-full object-contain object-center ${imgClassName}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1 text-zinc-500">
          <Crosshair className="w-5 h-5" />
          <span className="font-mono text-[10px] uppercase tracking-wider">{profile.name}</span>
        </div>
      )}
    </div>
  );
}
