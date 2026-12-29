import React from 'react';

interface PageLayoutProps {
  /** Page content */
  children: React.ReactNode;
  /** Optional main class overrides */
  mainClassName?: string;
}

/**
 * The main area of a standard page, with consistent padding.
 */
export const PageLayout: React.FC<PageLayoutProps> = ({
  children,
  mainClassName = '',
}) => {
  return (
    <main className={`container mx-auto px-4 py-8 md:pb-12 ${mainClassName}`}>
      {children}
    </main>
  );
};
