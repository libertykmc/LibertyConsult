export default function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
  return <span className={`avatar ${large ? 'avatar-large' : ''}`}>{initials}</span>
}
