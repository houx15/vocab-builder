export function Brand({ label = '芽芽单词' }: { label?: string }) {
  return (
    <div className="brand">
      <img src="/favicon.svg" alt="" width={42} height={42} />
      <span>{label}</span>
    </div>
  )
}
