import React from 'react'
import SearchBarBase from './SearchBarBase'

interface SearchBarProps {
  value?: string
  onChange: React.ChangeEventHandler<HTMLInputElement>
  onClearSearch?: () => void
  loading?: boolean
  disabled?: boolean
  placeholder?: string
  styles?: string
  className?: string
}

const SearchBar = ({
  value = '',
  onChange,
  onClearSearch,
  loading,
  disabled,
  placeholder,
  styles,
  className,
}: SearchBarProps) => (
  <SearchBarBase
    className={className}
    styles={styles}
    disabled={disabled}
    value={value}
    onChange={onChange}
    placeholder={placeholder}
    loading={loading}
    hasContent={value !== ''}
    onClearSearch={onClearSearch}
  />
)

export default SearchBar
