import React, { Component } from 'react'
import './SpinnerButton.css'

interface SpinnerProps {
  size?: string
  color?: string
  className?: string
}

class Spinner extends Component<SpinnerProps> {
  static defaultProps = {
    size: 'small',
    color: '#fff',
  }

  render() {
    const style = { borderColor: `${this.props.color} transparent transparent transparent` }
    return (
      <div className={`loading-indicator loading-indicator__${this.props.size} ${this.props.className}`}>
        <div style={style} />
        <div style={style} />
        <div style={style} />
        <div style={style} />
      </div>
    )
  }
}
export default Spinner
