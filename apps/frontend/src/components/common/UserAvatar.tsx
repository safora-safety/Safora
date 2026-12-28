import React, { useEffect, useState } from 'react';
import { toSafeHttpUrl } from '../../utils/safeUrl';

interface UserAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const getInitials = (name?: string | null): string => {
  if (!name || !name.trim()) return 'US';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return parts[0].substring(0, 2).toUpperCase();
};

const sizeMap = {
  sm: 'w-9 h-9 text-xs rounded-xl',
  md: 'w-10 h-10 text-xs rounded-xl',
  lg: 'w-12 h-12 text-sm rounded-xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name,
  avatarUrl,
  size = 'sm',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const safeUrl = toSafeHttpUrl(avatarUrl);
  const showImage = Boolean(safeUrl) && !imgError;

  if (showImage) {
    return (
      <img
        src={safeUrl!}
        alt={name ? `${name} avatar` : 'User avatar'}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${sizeMap[size]} object-cover border border-white/15 bg-obsidian-900 shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${sizeMap[size]} bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 flex items-center justify-center font-bold uppercase shrink-0 ${className}`}
      aria-label={name ? `${name} initials` : 'User initials'}
    >
      {getInitials(name)}
    </div>
  );
};

export default UserAvatar;
