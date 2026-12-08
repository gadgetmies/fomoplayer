import './SearchBar.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import React from 'react'
import Spinner from './Spinner'

const getInputClassName = (styles?: string, inputClassName = 'search') => {
  const styleClasses = (styles || '')
    .split(/\s/)
    .filter(Boolean)
    .map((style) => `text-input-${style}`)
    .join(' ')
  return `text-input ${inputClassName} ${styleClasses}`.trim()
}

interface SearchBarBaseProps {
  className?: string
  barClassName?: string
  styles?: string
  disabled?: boolean
  value?: string
  onChange?: React.ChangeEventHandler<HTMLInputElement>
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
  placeholder?: string
  loading?: boolean
  hasContent?: boolean
  onClearSearch?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  onContainerClick?: React.MouseEventHandler<HTMLDivElement>
  onInputClick?: React.MouseEventHandler<HTMLInputElement>
  onInputFocusChange?: React.FocusEventHandler<HTMLInputElement>
  inputClassName?: string
  childrenBeforeInput?: React.ReactNode
  childrenAfterInput?: React.ReactNode
}

const SearchBarBase = ({
  className,
  barClassName = 'search_bar',
  styles,
  disabled,
  value,
  onChange,
  onKeyDown,
  placeholder,
  loading,
  hasContent,
  onClearSearch,
  inputRef,
  onContainerClick,
  onInputClick,
  onInputFocusChange,
  inputClassName,
  childrenBeforeInput,
  childrenAfterInput,
}: SearchBarBaseProps) => (
  <div className={`search_container ${className || ''}`} onClick={onContainerClick}>
    <div className={barClassName}>
      {childrenBeforeInput}
      <input
        ref={inputRef}
        className={getInputClassName(styles, inputClassName)}
        disabled={disabled}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        onClick={onInputClick}
        onFocus={onInputFocusChange}
        onBlur={onInputFocusChange}
        autoComplete="off"
        spellCheck={false}
      />
      <span className="search-input-icon">
        {loading ? (
          <Spinner />
        ) : hasContent && !disabled ? (
          <FontAwesomeIcon
            onClick={(e) => {
              e.stopPropagation()
              onClearSearch?.()
            }}
            className="clear-search"
            icon="times-circle"
          />
        ) : (
          <FontAwesomeIcon icon="search" />
        )}
      </span>
    </div>
    {childrenAfterInput}
  </div>
)

export default SearchBarBase
