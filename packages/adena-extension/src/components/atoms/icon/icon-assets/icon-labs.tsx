import React, { ReactElement } from 'react';

const IconLabs = ({ className }: { className?: string }): ReactElement => {
  return (
    <svg
      className={className}
      width='18'
      height='18'
      viewBox='0 0 18 18'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
    >
      <path
        d='M7 2.5V7L3 13.6C2.5 14.5 3.1 15.5 4.1 15.5H13.9C14.9 15.5 15.5 14.5 15 13.6L11 7V2.5M5.75 2.5H12.25M5 11H13'
        stroke='#777777'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );
};

export default IconLabs;
