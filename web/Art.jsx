import React from 'react'
export const cuisines = [
  'South Indian',
  'Chinese',
  'Biryani',
  'Street Food',
  'Healthy',
  'Desserts',
  'North Indian',
  'Seafood',
]
export function Art({ index }) {
  return (
    <span
      className="art"
      data-art={index}
      aria-hidden="true"
      style={{
        backgroundPosition:
          (index % 3) * 50 + '% ' + Math.floor(index / 3) * 50 + '%',
      }}
    />
  )
}
