import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "../../../lib/utils";

export function FlipWords({
  words,
  duration = 2600,
  className
}) {
  const [currentWord, setCurrentWord] = useState(words[0]);
  const [isAnimating, setIsAnimating] = useState(false);

  const startAnimation = useCallback(() => {
    const word = words[words.indexOf(currentWord) + 1] || words[0];
    setCurrentWord(word);
    setIsAnimating(true);
  }, [currentWord, words]);

  useEffect(() => {
    if (!isAnimating) {
      const timer = setTimeout(() => {
        startAnimation();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [isAnimating, duration, startAnimation]);

  const wordParts = currentWord.split(" ");

  return (
    <span className={cn("inline-block relative min-h-[1.06em] align-top", className)}>
      <AnimatePresence
        mode="wait"
        onExitComplete={() => {
          setIsAnimating(false);
        }}
      >
        <motion.span
          initial={{
            opacity: 0,
            y: 10,
          }}
          animate={{
            opacity: 1,
            y: 0,
          }}
          transition={{
            type: "spring",
            stiffness: 120,
            damping: 14,
          }}
          exit={{
            opacity: 0,
            y: -8,
            filter: "blur(6px)",
            transition: {
              duration: 0.18,
              ease: "easeIn",
            },
          }}
          className="inline-block relative text-left text-terracotta font-serif italic font-normal tracking-tight"
          key={currentWord}
        >
          {wordParts.map((word, wordIndex) => (
            <React.Fragment key={word + wordIndex}>
              <motion.span
                initial={{ opacity: 0, y: 10, filter: "blur(6px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{
                  delay: wordIndex * 0.08,
                  duration: 0.3,
                }}
                className="inline-block whitespace-nowrap"
              >
                {word.split("").map((letter, letterIndex) => (
                  <motion.span
                    key={word + letterIndex}
                    initial={{ opacity: 0, y: 8, filter: "blur(6px)" }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    transition={{
                      delay: wordIndex * 0.08 + letterIndex * 0.025,
                      duration: 0.22,
                    }}
                    className="inline-block"
                  >
                    {letter}
                  </motion.span>
                ))}
              </motion.span>
              {wordIndex < wordParts.length - 1 && " "}
            </React.Fragment>
          ))}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export default FlipWords;
