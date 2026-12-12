import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { QuizBuilder, type QuizDraft } from './QuizBuilder'

function setup(onSubmit = vi.fn<(quiz: QuizDraft) => Promise<boolean>>().mockResolvedValue(true)) {
  render(<QuizBuilder busy={false} onSubmit={onSubmit} />)
  return { user: userEvent.setup(), onSubmit }
}

describe('QuizBuilder', () => {
  it('asks for the question text before anything else', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Quiz title'), 'Loops')
    await user.click(screen.getByRole('button', { name: 'Create quiz' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Write the question text for question 1.')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('requires a marked correct answer', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Question text'), 'What is 2 + 2?')
    await user.type(screen.getByLabelText('Option 1 of question 1'), '3')
    await user.type(screen.getByLabelText('Option 2 of question 1'), '4')
    await user.click(screen.getByRole('button', { name: 'Create quiz' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Mark the correct answer for question 1.')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('drops blank options and re-points the correct answer', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Quiz title'), '  Arithmetic  ')
    await user.type(screen.getByLabelText('Question text'), 'What is 2 + 2?')
    // Option 1 stays blank, so option 3 becomes the second choice.
    await user.type(screen.getByLabelText('Option 2 of question 1'), '3')
    await user.type(screen.getByLabelText('Option 3 of question 1'), '4')
    await user.click(screen.getByLabelText('Mark option 3 of question 1 as the correct answer'))
    await user.click(screen.getByRole('button', { name: 'Create quiz' }))

    expect(onSubmit).toHaveBeenCalledWith({
      title: 'Arithmetic',
      questions: [{ prompt: 'What is 2 + 2?', choices: ['3', '4'], correctChoice: 1 }],
    })
    // A successful save resets the builder.
    expect(screen.getByLabelText('Quiz title')).toHaveValue('')
  })

  it('rejects duplicate options regardless of case', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Question text'), 'Pick one')
    await user.type(screen.getByLabelText('Option 1 of question 1'), 'Yes')
    await user.type(screen.getByLabelText('Option 2 of question 1'), 'yes')
    await user.click(screen.getByRole('button', { name: 'Create quiz' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Question 1 has two options with the same text.')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('keeps the marked answer when an option above it is removed', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Question text'), 'Capital of France?')
    await user.type(screen.getByLabelText('Option 1 of question 1'), 'Rome')
    await user.type(screen.getByLabelText('Option 2 of question 1'), 'Paris')
    await user.type(screen.getByLabelText('Option 3 of question 1'), 'Berlin')
    await user.click(screen.getByLabelText('Mark option 2 of question 1 as the correct answer'))
    await user.click(screen.getByRole('button', { name: 'Remove option 1 of question 1' }))
    await user.click(screen.getByRole('button', { name: 'Create quiz' }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      questions: [{ prompt: 'Capital of France?', choices: ['Paris', 'Berlin'], correctChoice: 0 }],
    }))
  })
})
