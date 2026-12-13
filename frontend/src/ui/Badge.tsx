export default function Badge({ value }: { value: string }) {
  const key =
    value === 'Новое' || value === 'Новая'
      ? 'new'
      : value === 'В работе'
        ? 'work'
        : value === 'Ожидает клиента'
          ? 'wait'
          : value === 'Просрочена' ||
              value === 'Неактивен' ||
              value === 'Отменено' ||
              value === 'Отменена'
            ? 'danger'
            : 'success'
  return (
    <span className={`badge badge-${key}`}>
      <span className="badge-dot" />
      {value}
    </span>
  )
}
