import './PillButton.css'
import './buttons.css'
import React, { Component } from 'react'
interface PillButtonProps {
  className?: string
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  style?: React.CSSProperties
  title?: string
  children?: React.ReactNode
}

class PillButton extends Component<PillButtonProps> {
  onClick() {}
  render() {
    return (
      <button
        className={`button pill pill-button ${this.props.className || ''}`}
        onClick={(e) => this.props.onClick && this.props.onClick(e)}
        disabled={this.props.disabled}
        style={this.props.style}
        title={this.props.title}
      >
        <span className="pill-button-contents">{this.props.children}</span>
      </button>
    )
  }
}

export default PillButton
