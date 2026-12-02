import React from 'react';

interface BrandMarkProps {
  compact?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ compact = false }) => {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="24"
          height="24"
          rx="6"
          className="fill-[#1B5E4B] dark:fill-[#34A07D]"
        />
        <path
          d="M8.25 9.5C8.25 8.67157 8.92157 8 9.75 8H13.5V19.5H9.75C8.92157 19.5 8.25 18.8284 8.25 18V9.5Z"
          className="fill-[#F7F6F2] dark:fill-[#0D0E10]"
          fillOpacity="0.95"
        />
        <path
          d="M14.75 8H18.25C19.0784 8 19.75 8.67157 19.75 9.5V14.75L14.75 19.5V8Z"
          className="fill-[#F7F6F2] dark:fill-[#0D0E10]"
          fillOpacity="0.62"
        />
        <circle cx="18.25" cy="18.25" r="2" className="fill-[#F7F6F2] dark:fill-[#0D0E10]" />
      </svg>
      {!compact && (
        <span className="font-editorial text-[1.15rem] font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
          CampusConnect
        </span>
      )}
    </span>
  );
};
