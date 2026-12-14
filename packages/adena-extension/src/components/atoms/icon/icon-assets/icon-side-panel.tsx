import React, { ReactElement } from 'react';

const IconSidePanel = ({ className }: { className?: string }): ReactElement => {
  return (
    <svg
      className={className}
      width='18'
      height='18'
      viewBox='0 0 18 18'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
    >
      <rect x='2' y='3' width='14' height='12' rx='2' stroke='#777777' strokeWidth='1.3' />
      <path d='M11 3V15' stroke='#777777' strokeWidth='1.3' strokeLinecap='round' />
    </svg>
  );
};

export default IconSidePanel;
