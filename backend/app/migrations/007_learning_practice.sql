CREATE TABLE learning_practice (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    PRIMARY KEY (user_id, question_id)
);
