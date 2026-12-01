import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Claude answers in GitHub-flavoured Markdown (tables, strikethrough, task lists), which
// plain react-markdown does not parse. Wide tables scroll inside their own box so the
// analysis column never overflows.
const components: Components = {
  table: ({ children }) => <div className="prose-table"><table>{children}</table></div>,
};

/** Renders a streamed Claude answer; style it with the surrounding `.prose` class. */
export function ClaudeMarkdown({ children }: { children: string }) {
  return <Markdown remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown>;
}
