import React, { ReactElement } from 'react';

const IconAiAgent = ({ className }: { className?: string }): ReactElement => {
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
        d='M7.5 3.75C7.98 8.19 9.06 9.27 13.5 9.75C9.06 10.23 7.98 11.31 7.5 15.75C7.02 11.31 5.94 10.23 1.5 9.75C5.94 9.27 7.02 8.19 7.5 3.75Z'
        stroke='#777777'
        strokeWidth='1.3'
        strokeLinejoin='round'
      />
      <path
        d='M13.5 2C13.7 3.85 14.15 4.3 16 4.5C14.15 4.7 13.7 5.15 13.5 7C13.3 5.15 12.85 4.7 11 4.5C12.85 4.3 13.3 3.85 13.5 2Z'
        stroke='#777777'
        strokeWidth='1.3'
        strokeLinejoin='round'
      />
    </svg>
  );
};

export default IconAiAgent;
