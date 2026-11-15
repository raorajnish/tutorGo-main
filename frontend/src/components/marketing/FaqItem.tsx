interface FaqItemProps {
  question: string;
  answer: string;
}

/** Native disclosure controls retain keyboard access without client state. */
export function FaqItem({ question, answer }: FaqItemProps) {
  return (
    <details className="landing-faq" name="landing-questions">
      <summary>
        {question}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
        </svg>
      </summary>
      <p>{answer}</p>
    </details>
  );
}
